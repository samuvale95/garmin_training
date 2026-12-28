"""Personal access tokens for the MCP server: the only credential `/mcp` accepts.

A token is 32 random bytes behind a recognisable prefix, shown once when it is created;
the database keeps its SHA-256 digest only. A plain fast digest is enough because the
input has 256 bits of entropy -- there is nothing to guess, unlike a password.

Every call reads the row again, so revocation and expiry apply from the next request.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from psycopg.rows import dict_row

from . import admins, db

TOKEN_PREFIX = "passo_mcp_"
# `activate` publishes a draft to the calendar, so it is never granted by default.
SCOPES = ("read", "write", "activate")
DEFAULT_SCOPES = ("read", "write")
DEFAULT_LIFETIME = timedelta(days=90)
MAX_ACTIVE_TOKENS = 10
MAX_LABEL_LENGTH = 80
_MAX_TOKEN_LENGTH = 100

SCHEMA = """
CREATE TABLE IF NOT EXISTS mcp_token (
  user_id      TEXT NOT NULL,
  id           UUID NOT NULL,
  label        TEXT NOT NULL,
  scopes       TEXT[] NOT NULL CHECK (cardinality(scopes) > 0 AND scopes <@ ARRAY['read','write','activate']::text[]),
  token_hash   BYTEA NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '90 days'),
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE mcp_token ALTER COLUMN expires_at SET DEFAULT (now() + interval '90 days');
UPDATE mcp_token SET expires_at = created_at + interval '90 days' WHERE expires_at IS NULL;
ALTER TABLE mcp_token ALTER COLUMN expires_at SET NOT NULL;
"""

_COLUMNS = "id, label, scopes, created_at, expires_at, last_used_at, revoked_at"


class TokenError(Exception):
    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class Principal:
    """Who a verified token speaks for. The user id comes from here and nowhere else."""

    user_id: str
    token_id: str
    scopes: frozenset[str]


def ensure_schema() -> None:
    with db.connect() as conn, conn.transaction():
        conn.execute(SCHEMA)
        # This table decides who a caller is: on Supabase it must not be reachable through
        # the anon key the web app publishes. The backend owns it and is not restricted.
        admins.restrict_api_tables(conn, "mcp_token")


def _digest(token: str) -> bytes:
    return hashlib.sha256(token.encode("utf-8")).digest()


def _meta(row: dict) -> dict:
    stamp = lambda value: value.astimezone(timezone.utc).isoformat() if value else None  # noqa: E731
    return {
        "id": str(row["id"]),
        "label": row["label"],
        "scopes": list(row["scopes"]),
        "created_at": stamp(row["created_at"]),
        "expires_at": stamp(row["expires_at"]),
        "last_used_at": stamp(row["last_used_at"]),
        "revoked_at": stamp(row["revoked_at"]),
    }


def create_token(
    user_id: str,
    label: str,
    scopes: list[str] | tuple[str, ...] = DEFAULT_SCOPES,
    expires_at: datetime | None = None,
) -> tuple[dict, str]:
    """A new token as `(metadata, plaintext)`. The plaintext exists only in this return
    value. No expiry asked for means the default one, never an everlasting token."""
    label = label.strip()
    if not label or len(label) > MAX_LABEL_LENGTH or "\x00" in label:
        raise TokenError(f"Il nome del token deve avere da 1 a {MAX_LABEL_LENGTH} caratteri")
    requested = list(scopes)
    if not requested or len(set(requested)) != len(requested) or not set(requested) <= set(SCOPES):
        raise TokenError("Permessi non validi")
    now = datetime.now(timezone.utc)
    if expires_at is None:
        expires_at = now + DEFAULT_LIFETIME
    elif expires_at.tzinfo is None or expires_at <= now:
        raise TokenError("La scadenza deve essere una data futura con fuso orario")
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    with db.connect() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        # Serialises one user's creations, so two at once cannot both pass the limit.
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"mcp-token:{user_id}"])
        cur.execute(
            """SELECT count(*) AS active FROM mcp_token WHERE user_id = %s
               AND revoked_at IS NULL AND expires_at > now()""",
            [user_id],
        )
        if cur.fetchone()["active"] >= MAX_ACTIVE_TOKENS:
            raise TokenError(f"Hai già {MAX_ACTIVE_TOKENS} token attivi: revocane uno", 409)
        cur.execute(
            f"""INSERT INTO mcp_token(user_id, id, label, scopes, token_hash, expires_at)
                VALUES (%s, %s, %s, %s, %s, %s) RETURNING {_COLUMNS}""",
            [user_id, uuid4(), label, [s for s in SCOPES if s in requested], _digest(token), expires_at],
        )
        return _meta(cur.fetchone()), token


def list_tokens(user_id: str) -> list[dict]:
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(f"SELECT {_COLUMNS} FROM mcp_token WHERE user_id = %s ORDER BY created_at DESC, id", [user_id])
        return [_meta(row) for row in cur.fetchall()]


def revoke_token(user_id: str, token_id: str) -> str:
    """Revoke one of the user's own tokens; repeating it is fine. Anyone else's id and an
    id that never existed give the same 404."""
    try:
        parsed = UUID(token_id)
    except ValueError:
        raise TokenError("Token non trovato", 404) from None
    with db.connect() as conn, conn.transaction():
        cursor = conn.execute(
            "UPDATE mcp_token SET revoked_at = COALESCE(revoked_at, now()) WHERE user_id = %s AND id = %s",
            [user_id, parsed],
        )
        if cursor.rowcount == 0:
            raise TokenError("Token non trovato", 404)
    return str(parsed)


def authenticate(token: str) -> Principal | None:
    """The principal behind a token that exists, is not revoked and has not expired."""
    if not token.startswith(TOKEN_PREFIX) or len(token) > _MAX_TOKEN_LENGTH or not token.isascii():
        return None
    digest = _digest(token)
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT user_id, id, scopes, token_hash FROM mcp_token WHERE token_hash = %s
               AND revoked_at IS NULL AND expires_at > now()""",
            [digest],
        )
        row = cur.fetchone()
    if row is None or not hmac.compare_digest(bytes(row["token_hash"]), digest):
        return None
    return Principal(row["user_id"], str(row["id"]), frozenset(row["scopes"]))


def mark_used(principal: Principal) -> None:
    with db.connect() as conn:
        conn.execute(
            "UPDATE mcp_token SET last_used_at = now() WHERE user_id = %s AND id = %s",
            [principal.user_id, UUID(principal.token_id)],
        )
