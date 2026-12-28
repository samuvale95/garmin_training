"""Per-user Garmin/Strava credentials, held in Postgres instead of a file on disk.

`garmin_sync.GarminSync` and `strava_sync.StravaSync` are untouched -- both already take
a `tokenstore` path and read/write plain files there, which is exactly the shape this
module needs to sit underneath. For the duration of one call, a user's encrypted blob is
decrypted into a throwaway temp path, handed to the existing sync class, and whatever
that class wrote is read back and re-persisted before the temp path is removed. Nothing
above this module has to know the tokenstore ever left Postgres.

The blobs are encrypted at rest with a server-held key (`TOKEN_ENCRYPTION_KEY`): a Garmin
or Strava token is functionally equivalent to that account's password (full read access,
and for Garmin, delete access to workouts), so it gets the same treatment a password
hash would, not the treatment a cache entry would.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import shutil
import tempfile
from contextlib import contextmanager
from datetime import timezone
from pathlib import Path
from typing import Iterator

from cryptography.fernet import Fernet, InvalidToken

from .. import admins, db
from ..garmin_sync import GarminSyncError

logger = logging.getLogger(__name__)

SCHEMA = """
CREATE TABLE IF NOT EXISTS garmin_credentials (
  user_id    TEXT PRIMARY KEY,
  blob       BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS strava_credentials (
  user_id    TEXT PRIMARY KEY,
  blob       BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Last successful read from Strava; outside the blob, so it never rewrites the tokens.
ALTER TABLE strava_credentials ADD COLUMN IF NOT EXISTS last_sync_at TIMESTAMPTZ;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'strava_credentials'::regclass
                   AND attname = 'needs_reconnect' AND NOT attisdropped) THEN
        ALTER TABLE strava_credentials ADD COLUMN needs_reconnect BOOLEAN;
        ALTER TABLE strava_credentials ALTER COLUMN needs_reconnect SET DEFAULT FALSE;
    END IF;
END $$;
ALTER TABLE garmin_credentials ADD COLUMN IF NOT EXISTS needs_reconnect BOOLEAN NOT NULL DEFAULT FALSE;
"""


def ensure_schema() -> None:
    def ddl(conn):
        conn.execute(SCHEMA)
        admins.restrict_api_tables(conn, "garmin_credentials", "strava_credentials")

    db.schema_step("provider-credentials-schema", ddl)
    try:
        cipher = _fernet()
    except (RuntimeError, ValueError):
        return
    with db.connect() as conn:
        for user_id, blob in conn.execute(
            "SELECT user_id, blob FROM strava_credentials WHERE needs_reconnect IS NULL",
        ).fetchall():
            bundle = _open_bundle(bytes(blob), cipher)
            conn.execute(
                """UPDATE strava_credentials SET needs_reconnect = %s
                   WHERE user_id = %s AND blob = %s AND needs_reconnect IS NULL""",
                [_strava_needs_reconnect(bundle), user_id, blob],
            )


def save_strava_state(user_id: str, state: str) -> None:
    digest = hashlib.sha256(state.encode("utf-8")).digest()
    with db.connect() as conn:
        conn.execute(
            "DELETE FROM strava_oauth_state WHERE user_id = %s AND expires_at <= now()", [user_id],
        )
        conn.execute(
            """INSERT INTO strava_oauth_state (user_id, state_hash, expires_at)
               VALUES (%s, %s, now() + interval '10 minutes')""",
            [user_id, digest],
        )


def consume_strava_state(user_id: str, state: str) -> bool:
    digest = hashlib.sha256(state.encode("utf-8")).digest()
    with db.connect() as conn:
        row = conn.execute(
            """DELETE FROM strava_oauth_state
               WHERE user_id = %s AND state_hash = %s AND expires_at > clock_timestamp()
               RETURNING 1""",
            [user_id, digest],
        ).fetchone()
    return row is not None


def clear_strava_states(user_id: str) -> None:
    with db.connect() as conn:
        conn.execute("DELETE FROM strava_oauth_state WHERE user_id = %s", [user_id])


def _fernet() -> Fernet:
    key = os.getenv("TOKEN_ENCRYPTION_KEY")
    if not key:
        raise RuntimeError(
            "TOKEN_ENCRYPTION_KEY is not configured. Generate one with "
            "`python -c \"from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())\"`"
        )
    return Fernet(key.encode())


# ---- directory <-> encrypted blob, for Garmin's tokenstore ---------------------------


def _pack_directory(directory: Path) -> dict[str, str]:
    """Every file under `directory`, relative path -> base64 content.
    Generic on purpose: `garth` (behind `garminconnect`) owns the exact filenames inside
    a tokenstore directory, and this must survive that changing between versions."""
    files: dict[str, str] = {}
    if directory.exists():
        for path in sorted(directory.rglob("*")):
            if path.is_file():
                rel = path.relative_to(directory).as_posix()
                files[rel] = base64.b64encode(path.read_bytes()).decode("ascii")
    return files


def _unpack_directory(packed: bytes, directory: Path) -> None:
    files: dict[str, str] = json.loads(packed.decode())
    for rel, content_b64 in files.items():
        target = directory / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(base64.b64decode(content_b64))


class GarminCredentialsUnavailable(GarminSyncError):
    def __init__(self) -> None:
        super().__init__("Collegamento Garmin non disponibile")


class GarminReconnectRequired(GarminSyncError):
    def __init__(self) -> None:
        super().__init__("Ricollega Garmin nelle impostazioni")


def delete_garmin_credentials(user_id: str) -> None:
    with db.connect() as conn:
        conn.execute("DELETE FROM garmin_credentials WHERE user_id = %s", (user_id,))


@contextmanager
def materialized_garmin_tokenstore(user_id: str, *, replace: bool = False) -> Iterator[Path]:
    """Open the saved session, or start with an empty directory for an explicit login."""
    try:
        cipher = _fernet()
    except (RuntimeError, ValueError):
        raise GarminCredentialsUnavailable() from None
    with db.connect() as conn:
        row = conn.execute(
            "SELECT blob, needs_reconnect FROM garmin_credentials WHERE user_id = %s", (user_id,),
        ).fetchone()
    stored = bytes(row[0]) if row else None
    try:
        packed = cipher.decrypt(stored) if stored is not None else None
    except InvalidToken:
        raise GarminCredentialsUnavailable() from None
    if row and row[1] and not replace:
        raise GarminReconnectRequired()

    with tempfile.TemporaryDirectory(prefix="passo-garmin-") as directory:
        tmp_dir = Path(directory)
        if packed is not None and not replace:
            _unpack_directory(packed, tmp_dir)
        initial = _pack_directory(tmp_dir)
        try:
            yield tmp_dir
        except GarminReconnectRequired:
            if stored is not None and not replace:
                # The refusal belongs to this session, even if a concurrent login replaced it.
                with db.connect() as conn:
                    conn.execute(
                        "UPDATE garmin_credentials SET needs_reconnect = TRUE WHERE user_id = %s AND blob = %s",
                        (user_id, stored),
                    )
            raise
        updated = _pack_directory(tmp_dir)
        if not updated or initial == updated:
            return
        encrypted = cipher.encrypt(json.dumps(updated).encode())
        with db.connect() as conn:
            if stored is None:
                conn.execute(
                    """INSERT INTO garmin_credentials (user_id, blob) VALUES (%s, %s)
                       ON CONFLICT (user_id) DO NOTHING""",
                    (user_id, encrypted),
                )
            else:
                conn.execute(
                    """UPDATE garmin_credentials SET blob = %s, updated_at = now(), needs_reconnect = FALSE
                       WHERE user_id = %s AND blob = %s AND (%s OR NOT needs_reconnect)""",
                    (encrypted, user_id, stored, replace),
                )


def _open_bundle(blob: bytes, cipher: Fernet | None = None) -> dict | None:
    """Open a token bundle when a key is available."""
    try:
        bundle = json.loads((cipher or _fernet()).decrypt(blob).decode())
    except (InvalidToken, ValueError):
        return None
    if isinstance(bundle, dict) and all(bundle.get(key) is None or isinstance(bundle[key], dict)
                                        for key in ("tokens", "shoes")):
        return bundle
    return None


def _strava_needs_reconnect(bundle: dict | None) -> bool:
    tokens = (bundle or {}).get("tokens") or {}
    return not tokens.get("refresh_token") or bool(tokens.get("needs_reconnect"))


def _read_json(path: Path) -> dict | None:
    return json.loads(path.read_text()) if path.exists() else None


def _persist_strava(
    user_id: str, stored: bytes | None, loaded: dict, synced: str | None,
    tokenstore: Path, shoestore: Path, *, failed: bool,
) -> None:
    tokens, shoes = _read_json(tokenstore), _read_json(shoestore)
    new_synced = tokens.pop("last_sync_at", None) if tokens else None
    bundle = {"tokens": tokens, "shoes": shoes}
    needs_reconnect = _strava_needs_reconnect(bundle)
    if bundle == loaded and new_synced == synced:
        return
    with db.connect() as conn:
        if tokens is None and shoes is None:
            if stored is not None:
                conn.execute("DELETE FROM strava_credentials WHERE user_id = %s AND blob = %s", [user_id, stored])
            return
        encrypted = _fernet().encrypt(json.dumps(bundle).encode()) if bundle != loaded else stored
        if stored is None:
            if not failed:
                conn.execute(
                    """INSERT INTO strava_credentials (user_id, blob, last_sync_at, needs_reconnect)
                       VALUES (%s, %s, %s, %s) ON CONFLICT (user_id) DO NOTHING""",
                    [user_id, encrypted, new_synced, needs_reconnect],
                )
        else:
            conn.execute(
                """UPDATE strava_credentials SET blob = %s, last_sync_at = GREATEST(last_sync_at, %s), needs_reconnect = %s,
                       updated_at = CASE WHEN blob IS DISTINCT FROM %s THEN now() ELSE updated_at END
                   WHERE user_id = %s AND blob = %s""",
                [encrypted, new_synced, needs_reconnect, encrypted, user_id, stored],
            )

@contextmanager
def materialized_strava_paths(user_id: str) -> Iterator[tuple[Path, Path]]:
    """(tokenstore file, shoestore file) for this user, for the life of the `with`
    block. Bundled into one Postgres row (`{"tokens": ..., "shoes": ...}`) since
    Strava's own module treats them as two files for one connection, not two
    independent resources. Changes are kept when the block raises too: a refused or
    renewed token is a fact whatever happened next."""
    tmp_dir = Path(tempfile.mkdtemp(prefix="passo-strava-"))
    tokenstore = tmp_dir / "tokens.json"
    shoestore = tmp_dir / "shoes.json"
    try:
        with db.connect() as conn:
            row = conn.execute(
                "SELECT blob, last_sync_at, needs_reconnect FROM strava_credentials WHERE user_id = %s", [user_id]
            ).fetchone()
        stored = bytes(row[0]) if row else None
        synced = row[1].astimezone(timezone.utc).isoformat(timespec="seconds") if row and row[1] else None
        loaded = {"tokens": None, "shoes": None}
        if stored is not None:
            # An unreadable row asks to connect again, and is left as it is until then.
            materialized = _open_bundle(stored)
            loaded = materialized or {"tokens": {"needs_reconnect": True}, "shoes": None}
            reconnect = _strava_needs_reconnect(materialized)
            if row[2] != reconnect:
                with db.connect() as conn:
                    conn.execute(
                        """UPDATE strava_credentials SET needs_reconnect = %s
                           WHERE user_id = %s AND blob = %s AND needs_reconnect IS DISTINCT FROM %s""",
                        [reconnect, user_id, stored, reconnect],
                    )

        if loaded.get("tokens") is not None:
            seen = {**loaded["tokens"], **({"last_sync_at": synced} if synced else {})}
            tokenstore.write_text(json.dumps(seen))
        if loaded.get("shoes") is not None:
            shoestore.write_text(json.dumps(loaded["shoes"]))

        failed = True
        try:
            yield tokenstore, shoestore
            failed = False
        finally:
            try:
                _persist_strava(user_id, stored, loaded, synced, tokenstore, shoestore, failed=failed)
            except Exception:
                if not failed:
                    raise
                logger.warning("could not store Strava state after an error", exc_info=True)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
