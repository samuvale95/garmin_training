"""Reconcile active database sessions with Garmin using verified workout links."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import threading
import time
from calendar import monthrange
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import date as date_type
from datetime import timedelta
from typing import Any
from uuid import uuid4

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import admins, db, stored_session
from .garmin_sync import (
    WINDOW_DAYS,
    ChangedSession,
    PlanDiff,
    garmin_readonly,
    GarminMutationError,
    GarminSync,
    ScheduledWorkout,
    SyncResult,
    has_passo_marker as _has_marker,
    legacy_workout_fingerprint,
    passo_marker as _marker,
    provider_http_status,
    read_remote_workout as _remote,
    session_key,
    verification_error,
    workout_fingerprint,
)
from .models import (
    MAX_REPETITIONS,
    MIN_REPETITIONS,
    RepeatBlock,
    TrainingSession,
    flatten_steps,
    sport_from_garmin_key,
    sport_payload,
)

logger = logging.getLogger(__name__)

# Between two Garmin writes: one user's edits must not look like a burst to Garmin.
WRITE_PAUSE_S = 0.5
MAX_ERROR_LENGTH = 300
# IDs the read-only client invents. They never existed on Garmin.
FAKE_ID_FLOOR = 9_000_000_000
_MONTHS = ("gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto",
           "settembre", "ottobre", "novembre", "dicembre")
# `pushed_hash` as written before the Passo marker: day|title|description|fingerprint.
_LEGACY_HASH = re.compile(r"\d{4}-\d{2}-\d{2}\|(.*)\|([0-9a-f]{16})", re.DOTALL)
LEGACY_EXTERNAL = ("Passo non può confermare di aver creato questo allenamento su Garmin, o è stato modificato lì: "
                   "non lo tocca. Per sostituirlo o toglierlo, rimuovilo dal calendario Garmin (da Passo, con "
                   "conferma, o da Garmin Connect).")
MOVE_NOT_SENT = ("Lo spostamento non è arrivato su Garmin e l’allenamento non è stato creato da Passo: "
                 "spostalo in Garmin Connect o ripetilo dal calendario Garmin.")

SCHEMA = """
CREATE TABLE IF NOT EXISTS garmin_link (
    user_id       TEXT NOT NULL,
    session_id    UUID NOT NULL,
    workout_id    BIGINT,
    scheduled_id  BIGINT,
    garmin_date   DATE,
    pushed_hash   TEXT,
    status        TEXT NOT NULL DEFAULT 'pending',
    error         TEXT,
    attempts      INTEGER NOT NULL DEFAULT 0,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, session_id)
);
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS managed_token TEXT;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS pending_hash TEXT;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS removal_started BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS move_date DATE;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS move_scheduled_id BIGINT;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS pending_schedule_started BOOLEAN;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS replacement JSONB;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS legacy_check TEXT;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS move_unsent BOOLEAN;
ALTER TABLE garmin_link ADD COLUMN IF NOT EXISTS existing_ids JSONB;
-- A move from the Garmin calendar of an entry no session holds, while it is half done. The
-- columns are those of a link, so that `_owned_entry` reads both.
CREATE TABLE IF NOT EXISTS garmin_move (
    user_id            TEXT NOT NULL,
    scheduled_id       BIGINT NOT NULL,
    workout_id         BIGINT NOT NULL,
    garmin_date        DATE NOT NULL,
    move_date          DATE NOT NULL,
    move_scheduled_id  BIGINT,
    move_unsent        BOOLEAN NOT NULL,
    existing_ids       JSONB,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, scheduled_id)
);
"""


@dataclass
class ReconcileReport:
    pushed: int = 0
    deleted: int = 0
    adopted: int = 0
    failed: int = 0
    stopped_early: str | None = None


def ensure_schema() -> None:
    with db.connect() as conn:
        conn.execute(SCHEMA)
        admins.restrict_api_tables(conn, "garmin_link", "garmin_move")


# ---- what the plan wants ------------------------------------------------------------------------


def _session_model(row: dict) -> TrainingSession:
    from .api import schemas  # the one place a stored session dict becomes a model

    if stored_session.problem(row.get("steps"), row.get("short_variant"), row.get("id")):
        raise ValueError(stored_session.WARNING)  # an empty workout would replace the real one
    payload = {
        "date": row["date"].isoformat() if isinstance(row["date"], date_type) else row["date"],
        "sport": sport_from_garmin_key(row["sport"]),
        "title": row["title"],
        "description": row.get("description"),
        "steps": row.get("steps") or [],
        "priority": row.get("priority") or "flexible",
        "min_duration_minutes": row.get("min_duration_minutes"),
        "short_variant": row.get("short_variant"),
        "is_short_active": bool(row.get("is_short_active")),
        "pool_length_m": row.get("pool_length_m"),
    }
    return schemas.TrainingSessionIn.model_validate(payload).to_model()


def effective(session: TrainingSession) -> TrainingSession:
    """The session as it should appear on the watch: the short variant when it is on."""
    return replace(
        session,
        title=session.effective_title,
        description=session.effective_description,
        steps=session.effective_steps,
        is_short_active=False,
        short_variant=None,
    )


def _today() -> date_type:
    from .programs import _today as local_today
    return local_today()


def _window(today: date_type) -> tuple[date_type, date_type]:
    return today - timedelta(days=1), today + timedelta(days=WINDOW_DAYS)


def _prepare(sync: GarminSync, row: dict) -> tuple[TrainingSession, str]:
    """A stored row as it goes to the watch, with its hash. Raises on a row that cannot."""
    session = effective(_session_model(row))
    return session, content_hash(sync, session)


def _unprepared(row: dict) -> str:
    day = row["date"]
    return (f"«{row['title']}» del {day.day} {_MONTHS[day.month - 1]} non si può preparare per Garmin. "
            "Controlla le fasi della seduta, oppure eliminala e ricreala.")


@dataclass(frozen=True)
class Unsendable:
    date: date_type
    sport: str
    title: str
    error: str


def wanted_sessions(user_id: str, today: date_type, *, session_id: str | None = None,
                    since: date_type | None = None, until: date_type | None = None,
                    broken: dict[str, Unsendable] | None = None) -> dict[str, TrainingSession]:
    """Active-plan sessions in the window, by ID, in their effective form. `since` and `until`
    move its ends. A session that cannot be prepared is left out and reported in `broken`."""
    start, end = _window(today)
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT ps.id, ps.date, ps.sport, ps.title, ps.description, ps.steps, ps.priority,
                      ps.min_duration_minutes, ps.short_variant, ps.is_short_active, ps.pool_length_m
               FROM plan_session ps
               JOIN user_training_plan utp ON utp.user_id = ps.user_id AND utp.id = ps.plan_id
               WHERE ps.user_id = %s AND ps.date BETWEEN %s AND %s AND utp.is_active
                 AND (%s::uuid IS NULL OR ps.id = %s::uuid)
               ORDER BY ps.date, ps.position, ps.id""",
            [user_id, since or start, until or end, session_id, session_id],
        )
        rows = cur.fetchall()
    sync, wanted = GarminSync(), {}
    for row in rows:
        try:
            wanted[str(row["id"])] = _prepare(sync, row)[0]
        except Exception:  # noqa: BLE001 - one bad row must not stop the others
            logger.warning("Seduta %s non preparabile per Garmin", row["id"], exc_info=True)
            if broken is not None:
                broken[str(row["id"])] = Unsendable(row["date"], sport_from_garmin_key(row["sport"]),
                                                    row["title"], _unprepared(row))
    return wanted


def content_hash(sync: GarminSync, session: TrainingSession) -> str:
    payload = sync.build_workout_payload(session)
    title = payload.get("workoutName")
    content = json.dumps([session.date.isoformat(), title, payload.get("description") or "",
                          workout_fingerprint(payload)], ensure_ascii=False)
    return json.dumps([title, hashlib.sha256(content.encode("utf-8")).hexdigest()], ensure_ascii=False)


# ---- what Garmin has --------------------------------------------------------------------------


def _links(user_id: str) -> dict[str, dict]:
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT * FROM garmin_link WHERE user_id = %s", [user_id])
        return {str(row["session_id"]): row for row in cur.fetchall()}


def ownership_tokens(user_id: str, workout_ids: set[int]) -> dict[int, set[str]]:
    """Only tokens persisted for these exact workout IDs can authorize a direct mutation."""
    if not workout_ids:
        return {}
    with db.connect() as conn:
        rows = conn.execute(
            """SELECT workout_id, managed_token, replacement FROM garmin_link
               WHERE user_id = %s AND (workout_id = ANY(%s) OR (replacement->>'workout_id')::bigint = ANY(%s))""",
            [user_id, list(workout_ids), list(workout_ids)],
        ).fetchall()
    tokens: dict[int, set[str]] = {}
    for workout_id, token, replacement in rows:
        replacement = replacement or {}
        for owned_id, owned_token in ((workout_id, token),
                                      (replacement.get("workout_id"), replacement.get("managed_token"))):
            if owned_id in workout_ids and owned_token:
                tokens.setdefault(owned_id, set()).add(owned_token)
    return tokens


def passo_entries(user_id: str, workout_ids: set[int]) -> set[int]:
    """The calendar IDs recorded as Passo's for these workouts, for a direct deletion."""
    return {item[key] for link in _links(user_id).values()
            for item in (link, link.get("replacement") or {}) if item.get("workout_id") in workout_ids
            for key in ("scheduled_id", "move_scheduled_id") if item.get(key)}


def linked_sessions(user_id: str, workouts: list[ScheduledWorkout]) -> dict[int, str]:
    """Which of these calendar entries are Passo's own for a session still in the database,
    by calendar ID. A copy the user scheduled of the same workout is not one."""
    links = _links(user_id)
    found = {}
    for workout in workouts:
        sids = [sid for sid, link in links.items()
                if any(item.get("workout_id") == workout.workout_id and _owned_entry(item, workout, confirmed=True)
                       for item in (link, _replacement_link(link)) if item)]
        if len(sids) == 1:
            found[workout.scheduled_workout_id] = sids[0]
    if not found:
        return {}
    with db.connect() as conn:
        existing = {row[0] for row in conn.execute(
            "SELECT id::text FROM plan_session WHERE user_id = %s AND id::text = ANY(%s)",
            [user_id, list(set(found.values()))]).fetchall()}
    return {entry: sid for entry, sid in found.items() if sid in existing}


def made_by_passo(user_id: str, session_id: str) -> bool:
    """From the record alone: False for a workout Passo matched but did not create."""
    link = _fresh_link(user_id, session_id)
    return bool(link.get("managed_token")) and link.get("legacy_check") != "external"


def expect_removal(user_id: str, session_id: str) -> None:
    """Record that the entry Passo holds for this session has to come off the calendar, so
    that a later push does it even for a past day. No other entry is claimed."""
    link = _fresh_link(user_id, session_id)
    if link and not _in_progress(link):
        _save_link(user_id, session_id, removal_started=True, status="pending", error=None)


def expect_removals(cur, user_id: str, session_ids) -> None:
    """`expect_removal` for several sessions, in the transaction that deletes them."""
    if garmin_readonly():
        return
    cur.execute(
        """UPDATE garmin_link SET removal_started = TRUE, status = 'pending', error = NULL, updated_at = now()
           WHERE user_id = %s AND session_id::text = ANY(%s) AND move_date IS NULL AND replacement IS NULL
             AND pending_hash IS NULL AND NOT removal_started""",
        [user_id, list(session_ids)])


def _save_link(user_id: str, session_id: str, **fields: Any) -> None:
    if garmin_readonly():
        return
    columns = ["user_id", "session_id", *fields]
    values = [user_id, session_id, *(Jsonb(value) if key in ("replacement", "existing_ids") and value is not None
                                     else value for key, value in fields.items())]
    updates = ", ".join(f"{k} = EXCLUDED.{k}" for k in fields)
    with db.connect() as conn:
        conn.execute(
            f"INSERT INTO garmin_link ({', '.join(columns)}, updated_at) "
            f"VALUES ({', '.join(['%s'] * len(columns))}, now()) "
            f"ON CONFLICT (user_id, session_id) DO UPDATE SET {updates}, updated_at = now()",
            values,
        )


def _drop_link(user_id: str, session_id: str) -> None:
    if garmin_readonly():
        return
    with db.connect() as conn:
        conn.execute("DELETE FROM garmin_link WHERE user_id = %s AND session_id = %s", [user_id, session_id])


def _fail(user_id: str, session_id: str, error: str, attempts: int) -> None:
    _save_link(user_id, session_id, status="failed", error=error[:MAX_ERROR_LENGTH], attempts=attempts + 1)


def _successful(status):
    return status in ("ok", "adopted")


def _direct_move(user_id: str, scheduled_id: int) -> dict:
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT * FROM garmin_move WHERE user_id = %s AND scheduled_id = %s", [user_id, scheduled_id])
        return cur.fetchone() or {}


def _save_direct_move(user_id: str, scheduled_id: int, **fields: Any) -> None:
    """Insert or update. A new record names every column the table requires."""
    if garmin_readonly():
        return
    values = [Jsonb(value) if key == "existing_ids" and value is not None else value for key, value in fields.items()]
    with db.connect() as conn:
        if "workout_id" not in fields:
            conn.execute(f"UPDATE garmin_move SET {', '.join(f'{k} = %s' for k in fields)}, updated_at = now() "
                         "WHERE user_id = %s AND scheduled_id = %s", [*values, user_id, scheduled_id])
            return
        columns = ["user_id", "scheduled_id", *fields]
        updates = ", ".join(f"{k} = EXCLUDED.{k}" for k in fields)
        conn.execute(
            f"INSERT INTO garmin_move ({', '.join(columns)}) VALUES ({', '.join(['%s'] * len(columns))}) "
            f"ON CONFLICT (user_id, scheduled_id) DO UPDATE SET {updates}, updated_at = now()",
            [user_id, scheduled_id, *values],
        )


def _direct_moves(user_id: str) -> list[dict]:
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT * FROM garmin_move WHERE user_id = %s ORDER BY updated_at", [user_id])
        return cur.fetchall()


def close_direct_moves(user_id: str, removed: set[int]) -> None:
    """Forget the half moves one of whose two entries has just come off the calendar."""
    if garmin_readonly() or not removed:
        return
    with db.connect() as conn:
        conn.execute("DELETE FROM garmin_move WHERE user_id = %s AND (scheduled_id = ANY(%s) "
                     "OR move_scheduled_id = ANY(%s))", [user_id, list(removed), list(removed)])


def _drop_direct_move(user_id: str, scheduled_id: int) -> None:
    if garmin_readonly():
        return
    with db.connect() as conn:
        conn.execute("DELETE FROM garmin_move WHERE user_id = %s AND scheduled_id = %s", [user_id, scheduled_id])


# ---- links written before the Passo marker ----------------------------------------------------


def _legacy(link) -> bool:
    """A recorded workout nobody has yet marked as Passo's, or found not to be provably so."""
    workout_id = link.get("workout_id")
    if not workout_id or workout_id >= FAKE_ID_FLOOR or link.get("legacy_check") == "owned":
        return False
    if link.get("legacy_check") == "external":
        return True
    pushed = link.get("pushed_hash")
    if pushed is None:
        return not link.get("managed_token") and not _in_progress(link)
    return _LEGACY_HASH.fullmatch(pushed) is not None


def _legacy_hash(sync, session) -> str:
    payload = sync.build_workout_payload(session)
    return "|".join((session.date.isoformat(), payload.get("workoutName") or "",
                     payload.get("description") or "", legacy_workout_fingerprint(payload)))


def _legacy_proof(link, remote) -> bool:
    """Those releases recorded the hash only after uploading the workout themselves, so a
    remote definition that still produces it is theirs and unchanged."""
    found = _LEGACY_HASH.fullmatch(link.get("pushed_hash") or "")
    if not found:
        return False
    text, fingerprint = found.groups()
    title = f"{remote.get('workoutName') or ''}|"

    def plain(value):
        return str(value or "").replace("\r\n", "\n").strip()

    return (text.startswith(title) and plain(text[len(title):]) == plain(remote.get("description"))
            and legacy_workout_fingerprint(remote) == fingerprint)


def _passo_made(link, remote) -> bool:
    """Read-only: the marker is there, or an old link proves it can be put there."""
    if not remote:
        return False
    return _has_marker(remote, link.get("managed_token")) or (
        _legacy(link) and link.get("legacy_check") != "external" and _legacy_proof(link, remote))


def _claim_legacy(user_id, sid, sync, link, links) -> bool | None:
    """Put the marker on a workout an earlier release created. Once per link, and safe to
    repeat after a lost reply or a restart. None: the workout is no longer in the library."""
    workout_id = link["workout_id"]
    remote = _remote(sync, workout_id)
    if remote is None:
        return None
    token = link.get("managed_token")
    if not _has_marker(remote, token):
        shared = any(other != sid and row.get("workout_id") == workout_id for other, row in links.items())
        if shared or not _legacy_proof(link, remote):
            _save_link(user_id, sid, legacy_check="external")
            return False
        token = token or uuid4().hex
        _save_link(user_id, sid, managed_token=token)  # first: a lost reply is recognised on retry
        description = remote.get("description")
        marked = f"{_marker(token)}\n{description}" if description else _marker(token)
        sync.client.update_workout(workout_id, {**remote, "description": marked})
        if not _has_marker(_remote(sync, workout_id) or {}, token):
            raise SyncConflict("Garmin non ha confermato la verifica di un allenamento già inviato. Riprova.")
    _save_link(user_id, sid, legacy_check="owned")
    return True


def claim_legacy(user_id: str, workout_ids: set[int], sync) -> None:
    """Before a direct mutation, under the user lock: recognise the old workouts involved, so
    that the ones Passo created do not pass for the user's."""
    if garmin_readonly():
        return
    links = _links(user_id)
    try:
        for sid, link in links.items():
            if link.get("workout_id") in workout_ids and _legacy(link) and link.get("legacy_check") != "external":
                _claim_legacy(user_id, sid, sync, link, links)
    except Exception as exc:
        logger.warning("Verifica di un allenamento già inviato non riuscita", exc_info=True)
        raise verification_error(exc) from exc


def _settle_legacy(user_id, sid, sync, session, digest, link, calendar, links) -> dict:
    """The reconciler's first contact with an old link, before anything rewrites it. Returns
    the link to go on with: marked as Passo's, or empty once nothing of it is scheduled."""
    # None: gone from the library. False: not provably Passo's, now or at an earlier pass.
    claimed = False if link.get("legacy_check") == "external" else _claim_legacy(user_id, sid, sync, link, links)
    if claimed:
        # Untouched in Passo since it was sent: Garmin's copy stays as it is.
        if session and link.get("pushed_hash") == _legacy_hash(sync, session):
            _save_link(user_id, sid, pushed_hash=digest, status="ok", error=None, attempts=0)
        return _fresh_link(user_id, sid)
    if claimed is False and any(entry.workout_id == link["workout_id"] for entry in calendar):
        raise SyncConflict(LEGACY_EXTERNAL)
    _drop_link(user_id, sid)
    links.pop(sid, None)
    return {}


def _match_remote(sync, session, calendar, links, candidates_by_key, sid=None):
    key = session_key(session.date, session.title)
    sport_key = sport_payload(session.sport)["sportTypeKey"]
    # A workout another session holds cannot be this one, nor make it ambiguous.
    taken = {workout_id for other, link in links.items() if other != sid
             for workout_id in (link.get("workout_id"), (link.get("replacement") or {}).get("workout_id"))}
    matches = [w for w in calendar if w.workout_id not in taken and session_key(w.date, w.title) == key
               and sport_payload(w.sport)["sportTypeKey"] == sport_key]
    if not matches:
        return None, False
    if candidates_by_key[(key, sport_key)] != 1 or len(matches) != 1:
        return None, True
    match = matches[0]
    if sid in links and links[sid].get("workout_id") == match.workout_id:
        return None, True
    remote = _remote(sync, match.workout_id)
    expected = sync.build_workout_payload(session)
    if not remote or session_key(session.date, remote.get("workoutName", "")) != key:
        return None, True
    if (remote.get("description") or "").strip() != (expected.get("description") or "").strip():
        return None, True
    if workout_fingerprint(remote) != workout_fingerprint(expected):
        return None, True
    return match, False


def _find_upload(sync, token, digest):
    """Check the workout library before retrying an upload with no recorded response."""
    title = json.loads(digest)[0]
    matches = set()
    seen = set()
    for start in range(0, 5000, 50):
        page = sync.client.get_workouts(start, 50)
        if not isinstance(page, list):
            raise SyncConflict("Risposta Garmin incompleta durante la verifica di un invio")
        for entry in page:
            workout_id = int(entry["workoutId"])
            if workout_id in seen:
                raise SyncConflict("L’elenco Garmin è cambiato durante la verifica. Riprova.")
            seen.add(workout_id)
            if _has_marker(entry, token) or entry.get("workoutName") == title:
                remote = _remote(sync, workout_id)
                if remote and _has_marker(remote, token):
                    matches.add(workout_id)
        if len(page) < 50:
            break
    else:
        raise SyncConflict("Impossibile completare la verifica della libreria Garmin")
    if len(matches) > 1:
        raise SyncConflict("Più workout Garmin corrispondono allo stesso invio")
    return next(iter(matches), None)


class SyncConflict(Exception):
    pass


def _remote_id(sync, link):
    if not link.get("managed_token"):
        return None
    if link.get("workout_id"):
        return link["workout_id"]
    if link.get("pending_hash"):
        return _find_upload(sync, link["managed_token"], link["pending_hash"])
    return None


def _garmin_calendar(sync, today):
    return sync.list_scheduled_workouts(*_window(today))


def _replacement_link(link):
    replacement = link.get("replacement")
    return {**replacement, "garmin_date": date_type.fromisoformat(replacement["garmin_date"])} if replacement else {}


def _in_progress(link):
    return any(link.get(key) for key in ("move_date", "replacement", "pending_hash", "removal_started"))


def _calendar_range(today, wanted, links):
    """Include the recorded source and destinations even after they leave the window."""
    start, end = _window(today)
    days = [start, end]
    for sid, link in links.items():
        if _in_progress(link):
            days.extend((link.get("garmin_date"), link.get("move_date"),
                         _replacement_link(link).get("garmin_date")))
            if sid in wanted:
                days.append(wanted[sid].date)
        elif link.get("garmin_date") and link["garmin_date"] > end:
            days.append(link["garmin_date"])
    days = [day for day in days if day]
    first, last = min(days), max(days)
    # Garmin already returns these full months. Include copies just outside the
    # push window in the safety check before deleting a library workout.
    return first.replace(day=1), last.replace(day=monthrange(last.year, last.month)[1])


def _owned_entry(link, entry, *, confirmed: bool = False) -> bool:
    # Once known, the calendar ID is stronger evidence than the day: a user can
    # put a second instance of the same workout on either day.
    source_id = link.get("scheduled_id")
    move_id = link.get("move_scheduled_id")
    # Without an ID the only clue is the day, and only for an entry that was not there before
    # the call. A copy the user adds on that day while the outcome is unknown looks the same.
    new = entry.scheduled_workout_id not in (link.get("existing_ids") or ())
    source = (entry.scheduled_workout_id == source_id if source_id else
              new and entry.date == link.get("garmin_date") and link.get("pending_schedule_started") is not False)
    if move_id:
        destination = entry.scheduled_workout_id == move_id
    else:
        # Only the push's recovery of a lost reply may go by the day of a move: never when
        # nothing was sent, and never to decide what a user action is acting on.
        destination = (new and not confirmed and not link.get("move_unsent")
                       and entry.date == link.get("move_date"))
    return source or destination


def _certainly_not_sent(exc: Exception) -> bool:
    """Set by the calendar write itself (see `garmin_sync.certainly_not_sent`)."""
    return getattr(exc, "nothing_sent", False)


def _entry_ids(sync, workout_id, day, calendar) -> list[int]:
    """Every entry this workout already has, `day` read again: the user may have added one
    since the pass started."""
    return sorted({item.scheduled_workout_id for item in (*calendar, *sync.list_scheduled_workouts(day, day))
                   if item.workout_id == workout_id})


def _owned_entries(link, entries):
    owned = [entry for entry in entries if _owned_entry(link, entry)]
    for id_key, date_key in (("scheduled_id", "garmin_date"), ("move_scheduled_id", "move_date")):
        if not link.get(id_key) and sum(entry.date == link.get(date_key) for entry in owned) > 1:
            raise SyncConflict("Più voci Garmin corrispondono alla stessa data di Passo. Controlla il calendario.")
    return owned


def removal_verified(user_id: str, session_id: str, open_sync) -> bool:
    """Best-effort preflight for the deletion response. Reconcile checks again at write time."""
    if garmin_readonly():
        return False
    try:
        link = _fresh_link(user_id, session_id)
        workout_id = link.get("workout_id")
        # Without a token, only the hash an old release recorded could prove anything.
        if not (workout_id and (link.get("managed_token") or (_legacy(link) and link.get("pushed_hash")))):
            return False
        if not _in_progress(link) and link.get("garmin_date") and link["garmin_date"] < _window(_today())[0]:
            return False
        return open_sync(user_id, lambda sync: _passo_made(link, _remote(sync, workout_id)))
    except Exception:
        logger.warning("Verifica del workout Garmin non riuscita", exc_info=True)
        return False


def _remove_owned(user_id, sid, sync, link, calendar, *, record_removal=None) -> bool:
    """Take every entry of ours off the calendar, then drop the library workout."""
    workout_id = _remote_id(sync, link)
    if not workout_id:
        return False
    remote = _remote(sync, workout_id)
    if not remote or not _has_marker(remote, link.get("managed_token")):
        return False
    entries = [item for item in calendar if item.workout_id == workout_id]
    # An absent schedule might have been moved beyond the observed window.
    # Leave the library workout alone in that case.
    if not entries and link.get("scheduled_id") and not link.get("removal_started"):
        return False
    owned = _owned_entries(link, entries)
    if owned and not link.get("removal_started"):
        if record_removal:
            record_removal()
        else:
            _save_link(user_id, sid, removal_started=True)
    for entry in owned:
        sync.unschedule_calendar_entry(entry)
        calendar.remove(entry)
    # Deleting the workout would also take the entries the user added with it.
    if len(entries) > len(owned):
        return bool(owned)
    # The calendar was read when the pass started, which may be minutes ago: look again.
    days = [item.date for item in (*calendar, *entries)]
    days += [day for day in (link.get("garmin_date"), link.get("move_date")) if day]
    if sync.scheduled_elsewhere(workout_id, days, {item.scheduled_workout_id for item in owned}):
        return bool(owned)
    try:
        sync.client.delete_workout(workout_id)
    except Exception as exc:
        if provider_http_status(exc) != 404:
            raise
    return True


def _save_ok(user_id, sid, day, digest, workout_id, scheduled_id, *, adopted=False, **fields):
    _save_link(user_id, sid, workout_id=workout_id, scheduled_id=scheduled_id,
               garmin_date=day, move_date=None, move_scheduled_id=None, pushed_hash=digest, pending_hash=None,
               status="adopted" if adopted else "ok", error=None, attempts=0, removal_started=False,
               pending_schedule_started=None, move_unsent=None, existing_ids=None, **fields)


def _unschedule(sync, entry, calendar, failure: str) -> None:
    try:
        sync.unschedule_calendar_entry(entry)
    except Exception as exc:
        if provider_http_status(exc) in (401, 429):
            raise
        raise SyncConflict(failure) from exc
    calendar.remove(entry)


def _same_definition(sync, session, remote):
    expected = sync.build_workout_payload(session)
    description = (remote.get("description") or "").partition("\n")[2]
    return (remote.get("workoutName") == expected["workoutName"]
            and description.strip() == (expected.get("description") or "").strip()
            and workout_fingerprint(remote) == workout_fingerprint(expected))


def _move_owned(user_id, sid, sync, session, digest, link, calendar, entries, owned) -> None:
    """Keep the one desired entry. Release the source only after scheduling its successor."""
    workout_id = link["workout_id"]
    keep = min(owned, default=None, key=lambda item: (item.date != session.date,
                                                      item.scheduled_workout_id != link.get("scheduled_id")))
    if keep and keep.date == session.date:
        if (len(owned) > 1 and keep.date == link.get("move_date")
                and link.get("move_scheduled_id") != keep.scheduled_workout_id):
            _save_link(user_id, sid, move_scheduled_id=keep.scheduled_workout_id)
        for entry in owned:
            if entry is not keep:
                _unschedule(sync, entry, calendar, "La rimozione della vecchia data non è confermata. Riprova.")
        scheduled_id = keep.scheduled_workout_id
    else:
        for entry in owned:
            if entry is not keep:
                _unschedule(sync, entry, calendar, "La rimozione della vecchia data non è confermata. Riprova.")
        source = {"garmin_date": keep.date, "scheduled_id": keep.scheduled_workout_id} if keep else {}
        existing = _entry_ids(sync, workout_id, session.date, calendar)
        _save_link(user_id, sid, move_date=session.date, move_scheduled_id=None, move_unsent=False,
                   status="pending", pushed_hash=None, pending_hash=None, workout_id=workout_id,
                   existing_ids=existing, **source)
        try:
            scheduled_id = sync.schedule_calendar_entry(workout_id, session.date, source=keep)
        except Exception as exc:
            if _certainly_not_sent(exc):
                _save_link(user_id, sid, move_unsent=True)
            raise
        if scheduled_id in existing and not (keep and scheduled_id == keep.scheduled_workout_id):
            raise SyncConflict("Garmin ha restituito una voce già presente. Controlla il calendario.")
        _save_link(user_id, sid, move_scheduled_id=scheduled_id)
        calendar.append(ScheduledWorkout(scheduled_id, workout_id, session.date, session.sport, session.title))
        if keep and keep.scheduled_workout_id == scheduled_id:
            calendar.remove(keep)  # Garmin moved the entry itself
        elif keep:
            _unschedule(sync, keep, calendar,
                        "La nuova data è su Garmin. La rimozione della vecchia data non è confermata. Riprova.")
    _save_ok(user_id, sid, session.date, digest, workout_id, scheduled_id)


@dataclass(frozen=True)
class TrackedMove:
    scheduled: Callable[[int], None]
    writing: Callable[[list[int]], None]  # just before the call, with the IDs already on the new day
    moved: Callable[[int], None]  # call once only the new day is left
    failed: Callable[[Exception], None]  # the new day was not confirmed


def _tracked_link(links, source, definition):
    ours = [(sid, link) for sid, link in links.items() if link.get("workout_id") == source.workout_id
            and _has_marker(definition, link.get("managed_token"))]
    found = next((item for item in ours if _owned_entry(item[1], source, confirmed=True)), None)
    # On the day of an unconfirmed move it may be ours or a copy: the push settles that first.
    if found is None and any(_owned_entry(link, source) for _, link in ours):
        raise _move_in_progress()
    return found


def _move_in_progress():
    return GarminMutationError(409, "sync_running", "Un aggiornamento di questo allenamento è ancora in corso. "
                               "Riprova dopo il prossimo invio a Garmin.")


def move_arrivals(user_id: str):
    """For `_preflight_workouts`: whether the entry already on the new day belongs, with the
    source, to one move still in progress. Anything else there is the user's."""

    def ours(source: ScheduledWorkout, destination: ScheduledWorkout) -> bool:
        records = [*_links(user_id).values(), _direct_move(user_id, source.scheduled_workout_id)]
        return any(record.get("move_date") and record.get("workout_id") == source.workout_id
                   and _owned_entry(record, source) and _owned_entry(record, destination)
                   for record in records if record)

    return ours


def _still_half_moved(user_id: str, record: dict, sync) -> bool:
    """Reads both days of a direct move. With nothing left to finish (the old entry is gone, or
    nothing of it reached the new day) its record goes, so that nothing the user puts there
    later passes for it; an answer that was lost is learnt while the new entry is the only one."""
    calendar = _both_days(sync, record)
    arrived = [item for item in calendar if item.workout_id == record["workout_id"]
               and item.date == record["move_date"] and item.scheduled_workout_id != record["scheduled_id"]
               and _owned_entry(record, item)]
    if not arrived or not _left_behind(record, calendar):
        _drop_direct_move(user_id, record["scheduled_id"])
        return False
    if not record.get("move_scheduled_id") and len(arrived) == 1:
        record["move_scheduled_id"] = arrived[0].scheduled_workout_id
        _save_direct_move(user_id, record["scheduled_id"], move_scheduled_id=record["move_scheduled_id"])
    return True


def settle_direct_moves(user_id: str, sync) -> None:
    for record in _direct_moves(user_id):
        _still_half_moved(user_id, record, sync)


def _half_moved(record: dict):
    old, new = (f"{day.day} {_MONTHS[day.month - 1]}" for day in (record["garmin_date"], record["move_date"]))
    return GarminMutationError(409, "workout_changed", f"Lo spostamento dal {old} al {new} è rimasto a metà e "
                               f"l’allenamento è in entrambi i giorni. Sposta di nuovo al {new} la voce del {old}, "
                               "oppure elimina una delle due, poi riprova.")


def _refuse_half_moved(user_id: str, source: ScheduledWorkout, new_date: date_type, sync) -> None:
    """While both entries of a half move are on Garmin, only that same move may be repeated:
    taking either of them elsewhere would leave the other behind as a double."""
    try:
        for record in _direct_moves(user_id):
            ids = (record["scheduled_id"], record.get("move_scheduled_id"))
            if (record["workout_id"] != source.workout_id
                    or (source.scheduled_workout_id, new_date) == (record["scheduled_id"], record["move_date"])
                    or (record.get("move_scheduled_id") and source.scheduled_workout_id not in ids)):
                continue
            if _still_half_moved(user_id, record, sync) and source.scheduled_workout_id in (
                    record["scheduled_id"], record.get("move_scheduled_id")):
                raise _half_moved(record)
        # The same for a confirmed move of a session's entry whose new ID never came back.
        for link in _links(user_id).values():
            if (link.get("workout_id") == source.workout_id and _unfinished_users_move(link)
                    and source.scheduled_workout_id != link.get("scheduled_id") and _owned_entry(link, source)
                    and _left_behind(link, _both_days(sync, link))):
                raise _half_moved(link)
    except GarminMutationError:
        raise
    except Exception as exc:
        raise verification_error(exc) from exc


def _direct_tracker(user_id: str, source: ScheduledWorkout, new_date: date_type,
                    destination: ScheduledWorkout | None, sync) -> TrackedMove:
    """A move no link follows: remembered only until the old day is gone."""
    key = source.scheduled_workout_id
    _refuse_half_moved(user_id, source, new_date, sync)
    _save_direct_move(user_id, key, workout_id=source.workout_id, garmin_date=source.date, move_date=new_date,
                      move_scheduled_id=destination.scheduled_workout_id if destination else None,
                      move_unsent=destination is None, existing_ids=None)

    def writing(existing: list[int]) -> None:
        _save_direct_move(user_id, key, move_unsent=False, existing_ids=existing)

    def failed(exc: Exception) -> None:
        if _certainly_not_sent(exc):
            _drop_direct_move(user_id, key)
        # The write itself may or may not have happened (a failed read after it says neither,
        # and has no `nothing_sent`): look now, before a copy of the user's can pass for it.
        elif hasattr(exc, "nothing_sent") and (record := _direct_move(user_id, key)):
            try:
                _still_half_moved(user_id, record, sync)
            except Exception:  # noqa: BLE001 - the next push or move looks again
                logger.warning("Esito dello spostamento Garmin non letto", exc_info=True)

    def scheduled(scheduled_id: int) -> None:
        _save_direct_move(user_id, key, move_scheduled_id=scheduled_id)

    def moved(_scheduled_id: int) -> None:
        _drop_direct_move(user_id, key)

    return TrackedMove(scheduled, writing, moved, failed)


def move_tracker(user_id: str, sync):
    """The durable record of a direct calendar move. The returned function is called before
    any write, with the verified source entry and definition."""

    def track(source: ScheduledWorkout, definition: dict, new_date: date_type,
              destination: ScheduledWorkout | None) -> TrackedMove:
        found = None
        if str(definition.get("description") or "").startswith("[Passo:"):
            links = _links(user_id)
            if any(pending.get("workout_id") == source.workout_id
                   and _has_marker(definition, pending.get("managed_token"))
                   for pending in (row.get("replacement") or {} for row in links.values())):
                raise _move_in_progress()
            found = _tracked_link(links, source, definition)
        if found is None:
            return _direct_tracker(user_id, source, new_date, destination, sync)
        sid, link = found
        if link.get("replacement") or (link.get("move_date") and
                                       (source.date, new_date) != (link.get("garmin_date"), link["move_date"])):
            raise _move_in_progress()
        _save_link(user_id, sid, garmin_date=source.date, scheduled_id=source.scheduled_workout_id,
                   move_date=new_date, move_scheduled_id=destination.scheduled_workout_id if destination else None,
                   move_unsent=destination is None, existing_ids=None, status="pending", pushed_hash=None,
                   pending_hash=None)

        def writing(existing: list[int]) -> None:
            _save_link(user_id, sid, move_unsent=False, existing_ids=existing)

        def failed(exc: Exception) -> None:
            if _certainly_not_sent(exc):
                _save_link(user_id, sid, move_unsent=True)

        def scheduled(scheduled_id: int) -> None:
            _save_link(user_id, sid, move_scheduled_id=scheduled_id)

        def moved(scheduled_id: int) -> None:
            if not _in_progress(link) and _successful(link.get("status")) and new_date >= _window(_today())[0]:
                _save_link(user_id, sid, garmin_date=new_date, scheduled_id=scheduled_id,
                           move_date=None, move_scheduled_id=None, move_unsent=None, status=link["status"],
                           pushed_hash=link.get("pushed_hash"))
        return TrackedMove(scheduled, writing, moved, failed)

    def settle(source: ScheduledWorkout) -> None:
        """Nothing to write for this entry: a half move it belonged to may be over."""
        for record in _direct_moves(user_id):
            if source.scheduled_workout_id in (record["scheduled_id"], record.get("move_scheduled_id")):
                _still_half_moved(user_id, record, sync)

    track.ours = move_arrivals(user_id)
    track.settle = settle
    return track


def confirmed_move_tracker(user_id: str, session_id: str, sync):
    """The record of a confirmed move of a workout Passo did not create: the link follows
    the entry directly, so that no later pass has to find the workout again."""

    def track(source: ScheduledWorkout, definition: dict, new_date: date_type,
              destination: ScheduledWorkout | None) -> TrackedMove:
        session = _planned(user_id, session_id, _today())
        digest = content_hash(sync, session)
        _save_link(user_id, session_id, workout_id=source.workout_id, scheduled_id=source.scheduled_workout_id,
                   garmin_date=source.date, move_date=new_date,
                   move_scheduled_id=destination.scheduled_workout_id if destination else None,
                   move_unsent=destination is None, existing_ids=None,
                   pushed_hash=digest, pending_hash=None, status="pending", error=None, attempts=0,
                   removal_started=False, pending_schedule_started=None, replacement=None,
                   managed_token=None, legacy_check=None)

        def scheduled(scheduled_id: int) -> None:
            _save_link(user_id, session_id, move_scheduled_id=scheduled_id)

        def moved(scheduled_id: int) -> None:
            _save_ok(user_id, session_id, new_date, digest, source.workout_id, scheduled_id, adopted=True)

        def writing(existing: list[int]) -> None:
            _save_link(user_id, session_id, move_unsent=False, existing_ids=existing)

        def failed(exc: Exception) -> None:
            if _certainly_not_sent(exc):
                _save_link(user_id, session_id, move_unsent=True)

        return TrackedMove(scheduled, writing, moved, failed)

    return track


def _planned(user_id: str, session_id: str, today: date_type) -> TrainingSession | None:
    """The session of an active program, wherever its day is."""
    return wanted_sessions(user_id, today, session_id=session_id, since=date_type.min,
                           until=date_type.max).get(session_id)


def _users_entry(link) -> bool:
    """A workout the user made, matched to a session: Passo never writes it on its own."""
    return bool(link) and not link.get("managed_token") and not _legacy(link) and (
        link.get("status") == "adopted" or bool(link.get("move_date")))


def _follow_users_entry(user_id, sid, sync, session, link, calendar) -> bool:
    """Where a confirmed move of the user's workout ended up. False: nothing of it is left."""
    entry = _entry_on_day(link, calendar, session.date)
    if entry:
        _save_ok(user_id, sid, session.date, content_hash(sync, session), entry.workout_id,
                 entry.scheduled_workout_id, adopted=True)
        return True
    if any(item.scheduled_workout_id == link.get("scheduled_id") and item.workout_id == link.get("workout_id")
           for item in calendar):
        raise SyncConflict(MOVE_NOT_SENT)
    return False


def _unfinished_users_move(link) -> bool:
    return _users_entry(link) and bool(link.get("move_date"))


def _left_behind(link, calendar):
    """The entry a confirmed move started from, if it is still on its old day."""
    return next((item for item in calendar if item.scheduled_workout_id == link.get("scheduled_id")
                 and item.workout_id == link.get("workout_id") and item.date == link.get("garmin_date")), None)


def _finish_users_move(user_id, sid, sync, link, calendar) -> bool:
    """A confirmed move of the user's workout whose new day is there: the old entry comes off,
    and only once Garmin confirms it does the link settle. No other entry is touched."""
    if not _unfinished_users_move(link):
        return False
    arrived = _entry_on_day(link, calendar, link["move_date"])
    if not arrived:
        return False
    if old := _left_behind(link, calendar):
        _unschedule(sync, old, calendar, "La nuova data è su Garmin. La rimozione della vecchia data non è "
                                         "confermata. Riprova.")
    _save_ok(user_id, sid, link["move_date"], link.get("pushed_hash"), arrived.workout_id,
             arrived.scheduled_workout_id, adopted=True)
    return True


def _both_days(sync, link):
    return sync.list_scheduled_workouts(*sorted((link["garmin_date"], link["move_date"])))


def check_users_move(user_id: str, session_id: str, sync, source: ScheduledWorkout, new_date: date_type) -> None:
    """While both days of a confirmed move are on Garmin, only that same move can be repeated:
    anything else would forget one of the two entries."""
    link = _fresh_link(user_id, session_id)
    if not _unfinished_users_move(link) or (source.scheduled_workout_id, new_date) == (
            link.get("scheduled_id"), link["move_date"]):
        return
    calendar = _both_days(sync, link)
    if _left_behind(link, calendar) and _entry_on_day(link, calendar, link["move_date"]):
        raise _move_in_progress()


def finish_users_moves(user_id: str, session_ids, sync, chosen: set[int]) -> None:
    """Before the user's own entries are deleted: a move still open is completed first, unless
    the old entry is among the `chosen` calendar IDs and so goes anyway."""
    for sid in session_ids:
        link = _fresh_link(user_id, sid)
        if _unfinished_users_move(link) and link.get("scheduled_id") not in chosen:
            _finish_users_move(user_id, sid, sync, link, _both_days(sync, link))


def _verified_pending_upload(sync, link):
    workout_id = _remote_id(sync, link)
    if not workout_id:
        return None
    remote = _remote(sync, workout_id)
    if remote is None:
        return None
    if not _has_marker(remote, link["managed_token"]):
        raise SyncConflict("Impossibile verificare il workout creato da Passo")
    return workout_id


def _upload(sync, session, token):
    payload = sync.build_workout_payload(session)
    description = payload.get("description") or ""
    payload["description"] = f"{_marker(token)}\n{description}" if description else _marker(token)
    return int(sync.client.upload_workout(payload)["workoutId"])


def _entry_on_day(link, calendar, day):
    return next((entry for entry in calendar if entry.workout_id == link.get("workout_id")
                 and entry.date == day and _owned_entry(link, entry)), None)


def _schedule_pending(sync, session, pending, calendar, save, *, workout_id=None):
    uploaded_now = workout_id is not None
    if workout_id is None:
        workout_id = _verified_pending_upload(sync, pending)
    entries = [item for item in calendar if item.workout_id == workout_id]
    owned = _owned_entries(pending, entries)
    if owned:
        if owned[0].date != session.date:
            raise SyncConflict("La voce in corso di invio è stata spostata su Garmin. Controlla il calendario.")
        return workout_id, owned[0].scheduled_workout_id, pending["managed_token"]

    token = pending["managed_token"]
    if entries:
        if pending.get("scheduled_id"):
            raise SyncConflict("Il calendario Garmin è cambiato. Controlla la data dell’allenamento e riprova.")
        # Garmin can reuse any calendar entry of a library workout. Once the
        # user has scheduled it, release the token and create a distinct workout.
        token = uuid4().hex
        save(managed_token=token, workout_id=None, scheduled_id=None, pending_schedule_started=False,
             removal_started=False)
        workout_id = None
    if workout_id is None:
        workout_id = _upload(sync, session, token)
        uploaded_now = True
        save(workout_id=workout_id, scheduled_id=None, pending_schedule_started=False, removal_started=False)
    # A workout uploaded in this pass can have no entry yet.
    existing = [] if uploaded_now else _entry_ids(sync, workout_id, session.date, calendar)
    save(workout_id=workout_id, pending_schedule_started=True, existing_ids=existing)
    try:
        scheduled_id = sync.schedule_calendar_entry(workout_id, session.date)
    except Exception as exc:
        if _certainly_not_sent(exc):
            save(pending_schedule_started=False)
        raise
    calendar.append(ScheduledWorkout(scheduled_id, workout_id, session.date, session.sport, session.title))
    return workout_id, scheduled_id, token


def _save_replacement(user_id, sid, replacement, **fields):
    replacement.update(fields)
    _save_link(user_id, sid, replacement={**replacement, "garmin_date": replacement["garmin_date"].isoformat()})


def _remove_replacement(user_id, sid, sync, replacement, calendar):
    return _remove_owned(
        user_id, sid, sync, replacement, calendar,
        record_removal=lambda: _save_replacement(user_id, sid, replacement, removal_started=True),
    )


def _finish_replacement(user_id, sid, sync, session, digest, link, calendar, *, uploaded_id=None):
    """The old link stays authoritative until its replacement has a calendar entry."""
    replacement = _replacement_link(link)
    same_request = replacement["pending_hash"] == digest
    if same_request:
        workout_id, scheduled_id, _ = _schedule_pending(
            sync, session, replacement, calendar,
            lambda **fields: _save_replacement(user_id, sid, replacement, **fields), workout_id=uploaded_id,
        )
    else:
        workout_id = _verified_pending_upload(sync, replacement)
        entries = [entry for entry in calendar if entry.workout_id == workout_id]
        keep = next((entry for entry in _owned_entries(replacement, entries)
                     if entry.date == replacement["garmin_date"]), None)
        old_entries = [entry for entry in calendar if entry.workout_id == link.get("workout_id")]
        if keep is None or _owned_entries(link, old_entries):
            _remove_replacement(user_id, sid, sync, replacement, calendar)
            _save_link(user_id, sid, replacement=None)
            return False
        scheduled_id = keep.scheduled_workout_id

    # Capture the calendar identity before touching the old workout. A restart
    # can repeat the cleanup without claiming a copy the user scheduled later.
    if (workout_id, scheduled_id) != (replacement.get("workout_id"), replacement.get("scheduled_id")):
        _save_replacement(user_id, sid, replacement, workout_id=workout_id, scheduled_id=scheduled_id,
                          removal_started=False)
    _remove_owned(user_id, sid, sync, link, calendar)
    _save_ok(user_id, sid, replacement["garmin_date"], replacement["pending_hash"],
             workout_id, scheduled_id, managed_token=replacement["managed_token"], replacement=None)
    return True


def _replace_or_push(user_id, sid, sync, session, digest, link, calendar, links, keys, today):
    if link.get("replacement"):
        finished = _finish_replacement(user_id, sid, sync, session, digest, link, calendar)
        link = links[sid] = _fresh_link(user_id, sid)
        if finished and link["pushed_hash"] == digest:
            return "pushed"
    historic = not _in_progress(link) and link.get("garmin_date") and link["garmin_date"] < _window(today)[0]
    if not historic and link.get("managed_token") and link.get("pending_hash") != digest:
        workout_id = _remote_id(sync, link)
        remote = _remote(sync, workout_id) if workout_id else None
        if remote and _has_marker(remote, link["managed_token"]):
            entries = [entry for entry in calendar if entry.workout_id == workout_id]
            owned = _owned_entries(link, entries)
            # Scheduling by workout ID gives Garmin no source calendar ID. If
            # the user also scheduled it, create a separate workout before moving.
            present = any(entry.date == session.date for entry in owned)
            has_user_copies = len(entries) != len(owned)
            can_reuse = present or (not has_user_copies and
                                    (owned or not link.get("scheduled_id") or link.get("removal_started")))
            if can_reuse and _same_definition(sync, session, remote):
                resolved = {**link, "workout_id": workout_id}
                _move_owned(user_id, sid, sync, session, digest, resolved, calendar, entries, owned)
                return "pushed"
            if entries or link.get("scheduled_id"):
                replacement = {"managed_token": uuid4().hex, "pending_hash": digest,
                               "garmin_date": session.date.isoformat(), "pending_schedule_started": False}
                _save_link(user_id, sid, status="pending", error=None, replacement=replacement)
                uploaded_id = _upload(sync, session, replacement["managed_token"])
                replacement["workout_id"] = uploaded_id
                _save_link(user_id, sid, replacement=replacement)
                _finish_replacement(user_id, sid, sync, session, digest, {**link, "replacement": replacement}, calendar,
                                    uploaded_id=uploaded_id)
                links[sid] = _fresh_link(user_id, sid)
                return "pushed"

    current = _entry_on_day(link, calendar, session.date)
    if not link.get("move_date") and link.get("pushed_hash") == digest and current:
        _save_ok(user_id, sid, session.date, digest, current.workout_id, current.scheduled_workout_id,
                 adopted=not link.get("managed_token"))
        return None

    workout_id = None
    if link.get("pending_hash") != digest:
        if link:
            if not historic:
                _remove_owned(user_id, sid, sync, link, calendar)
            _drop_link(user_id, sid)
            links.pop(sid, None)
        if session.date < _window(today)[0]:
            return None
        match, blocked = _match_remote(sync, session, calendar, links, keys)
        if match:
            _save_ok(user_id, sid, session.date, digest, match.workout_id, match.scheduled_workout_id, adopted=True)
            links[sid] = {"workout_id": match.workout_id}
            return "adopted"
        if blocked:
            raise SyncConflict("C’è un workout Garmin simile. Controlla il calendario prima di riprovare.")
        # Persist the token first so a retry can recover a remotely successful upload.
        token = uuid4().hex
        _save_link(user_id, sid, managed_token=token, pending_hash=digest, garmin_date=session.date,
                   status="pending", error=None, attempts=0, pending_schedule_started=False)
        workout_id = _upload(sync, session, token)
        _save_link(user_id, sid, workout_id=workout_id)
        link = {"managed_token": token, "pending_hash": digest, "garmin_date": session.date,
                "workout_id": workout_id, "pending_schedule_started": False}
    workout_id, scheduled_id, token = _schedule_pending(
        sync, session, link, calendar, lambda **fields: _save_link(user_id, sid, **fields), workout_id=workout_id,
    )
    _save_ok(user_id, sid, session.date, digest, workout_id, scheduled_id, managed_token=token)
    links[sid] = {"workout_id": workout_id}
    return "pushed"


def apply_owned_change(user_id, sync, change, source, definition):
    """Use the durable reconciler for a verified Passo entry in a legacy sync preview."""
    links = _links(user_id)
    try:
        found = _tracked_link(links, source, definition)
    except GarminMutationError as exc:
        return SyncResult(change.session, False, str(exc))
    if found is None:
        return None
    sid, link = found
    session = effective(change.session)
    today = _today()
    wanted = {sid: session}
    start, end = _calendar_range(today, wanted, links)
    try:
        calendar = sync.list_scheduled_workouts(min(start, source.date, session.date), max(end, source.date, session.date))
        _replace_or_push(user_id, sid, sync, session, content_hash(sync, session), link, calendar, links,
                         _candidate_keys(wanted), today)
    except Exception as exc:
        logger.warning("Garmin replacement from preview failed", exc_info=True)
        error = str(exc) if isinstance(exc, SyncConflict) else "Operazione Garmin non confermata. Puoi riprovare."
        return SyncResult(change.session, False, error)
    return SyncResult(change.session, True)


def _candidate_keys(wanted):
    return Counter((session_key(s.date, s.title), sport_payload(s.sport)["sportTypeKey"])
                   for s in wanted.values())


def _followed(user_id, sid, session, link, today) -> tuple[bool, TrainingSession | None]:
    """`(True, None)`: the user's entry is already on the session's day, nothing to do. Else the
    session whose day a confirmed move has to be followed to, or `None` for the usual pass."""
    if _users_entry(link) and (link.get("move_date") or (
            session is None and link.get("garmin_date") and link["garmin_date"] > _window(today)[1])):
        planned = session or _planned(user_id, sid, today)
        if planned and planned.date in (link.get("move_date"), link.get("garmin_date")):
            return (False, planned) if link.get("move_date") else (True, None)
    return False, None


def _calendar_plan(today, wanted, links, broken=()):
    """`broken` sessions are still planned: what Garmin holds for them is not a removal."""
    start, _ = _window(today)
    for sid, link in links.items():
        if sid not in wanted and sid not in broken and (_in_progress(link) or link.get("garmin_date") is None
                                  or link["garmin_date"] >= start):
            yield sid, None, link
    for sid, session in wanted.items():
        yield sid, session, links.get(sid, {})


def _fresh_link(user_id, session_id):
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT * FROM garmin_link WHERE user_id=%s AND session_id=%s", [user_id, session_id])
        return cur.fetchone() or {}


def _up_to_date(session, digest, link, calendar):
    return bool(session and not _in_progress(link) and _successful(link.get("status"))
                and link.get("pushed_hash") == digest and _entry_on_day(link, calendar, session.date))


def align(user_id: str, sync: GarminSync, session_ids: set[str]) -> set[str]:
    """Run the push for these sessions only, under the caller's lock. Returns the ones
    Garmin has not confirmed."""
    today = _today()
    reconcile(user_id, sync, today=today, only=session_ids)
    pending = set()
    for sid in session_ids:
        link = _fresh_link(user_id, sid)
        session = wanted_sessions(user_id, today, session_id=sid).get(sid)
        if session is None and _users_entry(link):
            session = _planned(user_id, sid, today)  # kept past the window
        if session is None:
            settled = not link
        else:
            settled = (bool(link) and not _in_progress(link) and _successful(link.get("status"))
                       and link.get("garmin_date") == session.date)
        if not settled:
            pending.add(sid)
    return pending


def _unconfirmed(session: TrainingSession | None) -> str:
    """A write Garmin did not confirm. A saved session can hold values that new ones may not
    and Garmin may refuse: retrying would not help, so they are named."""
    if session is not None:
        cause = None
        if any(step.duration_value == 0 for step in flatten_steps(session.steps)):
            cause = "una fase di durata zero"
        elif any(isinstance(item, RepeatBlock) and item.reps < MIN_REPETITIONS for item in session.steps):
            cause = "un blocco da una sola ripetizione"
        elif any(isinstance(item, RepeatBlock) and item.reps > MAX_REPETITIONS for item in session.steps):
            cause = f"un blocco con più di {MAX_REPETITIONS} ripetizioni"
        if cause:
            return (f"Garmin non ha confermato «{session.title}»: la seduta ha {cause}, "
                    "che Garmin può rifiutare. Correggi le fasi oppure riprova.")
    return "Operazione Garmin non confermata. Puoi riprovare."


def reconcile(user_id: str, sync: GarminSync, *, today: date_type | None = None,
              cancelled=None, progress=None, only: set[str] | None = None) -> ReconcileReport:
    """Reconcile a DB snapshot under the caller's PostgreSQL user lock."""
    report = ReconcileReport()
    if garmin_readonly():
        report.stopped_early = "read_only"
        return report
    today = today or _today()
    if only is None:  # the whole push also closes the direct moves with nothing left to do
        try:
            settle_direct_moves(user_id, sync)
        except Exception:  # noqa: BLE001 - a later push or move looks again
            logger.warning("Spostamenti Garmin in sospeso non controllati", exc_info=True)
    broken: dict[str, Unsendable] = {}
    wanted = wanted_sessions(user_id, today, broken=broken)
    links = _links(user_id)
    # Finish outstanding operations even when an active session has aged out of the window.
    in_progress = {sid for sid, link in links.items() if _in_progress(link)}
    for sid in in_progress - wanted.keys() - broken.keys():
        wanted.update(wanted_sessions(user_id, today, session_id=sid, since=date_type.min, broken=broken))
    for sid, item in broken.items():
        if only is not None and sid not in only:
            continue
        link = links.get(sid, {})
        _fail(user_id, sid, item.error, link.get("attempts") or 0)
        report.failed += 1
        if progress:
            progress(item, link, "replace" if link.get("workout_id") else "create")(item.error)
    work = [item for item in _calendar_plan(today, wanted, links, broken) if only is None or item[0] in only]
    if not work:
        return report
    calendar = sync.list_scheduled_workouts(*_calendar_range(today, wanted, links))
    keys = _candidate_keys(wanted)
    for sid, session, link in work:
        if cancelled and cancelled():
            report.stopped_early = "cancelled"
            break
        # Interleaved Passo edits can supersede an operation before its remote call.
        # A queued pass picks up newly added rows and a cross-process pass waits for the lock.
        unsendable: dict[str, Unsendable] = {}
        fresh = wanted_sessions(user_id, today, session_id=sid, broken=unsendable,
                                since=date_type.min if sid in in_progress else None).get(sid)
        if fresh != session or unsendable:
            continue
        link = _fresh_link(user_id, sid)
        digest = content_hash(sync, session) if session else None
        stays, followed = _followed(user_id, sid, session, link, today)
        if stays:
            continue
        # A past session that leaves the window stays on Garmin as history: nothing to verify.
        legacy = _legacy(link) and not (link.get("garmin_date") and link["garmin_date"] < _window(today)[0])
        if not legacy and _up_to_date(session, digest, link, calendar):
            continue
        saved = None

        def begin():
            target = session or followed
            kind = "remove" if target is None else "replace" if link.get("workout_id") else "create"
            return progress(target, link, kind) if progress else None

        try:
            if legacy:
                link = _settle_legacy(user_id, sid, sync, session, digest, link, calendar, links)
                if _up_to_date(session, digest, link, calendar):
                    time.sleep(WRITE_PAUSE_S)
                    continue
            if _finish_users_move(user_id, sid, sync, link, calendar):
                link = links[sid] = _fresh_link(user_id, sid)
                stays, followed = _followed(user_id, sid, session, link, today)
                if stays:
                    time.sleep(WRITE_PAUSE_S)
                    continue
            saved = begin()
            if followed and _follow_users_entry(user_id, sid, sync, followed, link, calendar):
                links[sid] = _fresh_link(user_id, sid)
            elif session is None:
                removed = _remove_owned(user_id, sid, sync, link, calendar)
                if replacement := _replacement_link(link):
                    removed |= _remove_replacement(user_id, sid, sync, replacement, calendar)
                if removed:
                    report.deleted += 1
                links.pop(sid, None)
                _drop_link(user_id, sid)
            else:
                result = _replace_or_push(user_id, sid, sync, session, digest, link, calendar, links, keys, today)
                if result:
                    setattr(report, result, getattr(report, result) + 1)
        except Exception as exc:
            saved = saved or begin()
            if provider_http_status(exc) == 429:
                if saved:
                    saved("Garmin ha chiesto di riprovare più tardi")
                report.stopped_early = "rate_limited"
                return report
            if provider_http_status(exc) == 401:
                if saved:
                    saved("Ricollega Garmin nelle impostazioni")
                raise
            error = str(exc) if isinstance(exc, SyncConflict) else _unconfirmed(session)
            logger.warning("Garmin reconcile failed for a session", exc_info=True)
            _fail(user_id, sid, error, link.get("attempts") or 0)
            report.failed += 1
            if saved:
                saved(error)
        else:
            if saved:
                saved(None)
        time.sleep(WRITE_PAUSE_S)
    return report


def preview(user_id: str, sync: GarminSync, *, check_content: bool = False,
            today: date_type | None = None) -> PlanDiff:
    """Read-only diff. Removal candidates must carry the recorded Passo marker."""
    today = today or _today()
    broken: dict[str, Unsendable] = {}
    wanted = wanted_sessions(user_id, today, broken=broken)
    links = _links(user_id)
    calendar = _garmin_calendar(sync, today)
    keys = _candidate_keys(wanted)
    diff = PlanDiff([], [], [], content_checked=check_content)
    matched = set()
    for sid, session, link in _calendar_plan(today, wanted, links, broken):
        entries = [item for item in calendar if item.workout_id == link.get("workout_id")]
        workout = entries[0] if len(entries) == 1 else None
        if session is None:
            if (workout and _owned_entry(link, workout) and (link.get("managed_token") or _legacy(link))
                    and _passo_made(link, _remote(sync, workout.workout_id))):
                diff.to_remove.append(workout)
                matched.add(workout.scheduled_workout_id)
        elif workout:
            digest = content_hash(sync, session)
            remote = (_remote(sync, workout.workout_id)
                      if link.get("managed_token") or check_content or _legacy(link) else None)
            owned = _owned_entry(link, workout) and _passo_made(link, remote)
            current = (digest, _legacy_hash(sync, session)) if _legacy(link) else (digest,)
            different = workout.date != session.date or link.get("pushed_hash") not in current
            if check_content and remote:
                different |= workout_fingerprint(remote) != workout_fingerprint(sync.build_workout_payload(session))
            if different and owned:
                diff.changed.append(ChangedSession(session, workout, workout_fingerprint(sync.build_workout_payload(session)),
                                                   workout_fingerprint(remote)))
            elif not different:
                diff.already_present.append(session)
            else:
                adoption, blocked = _match_remote(sync, session, calendar, links, keys, sid)
                if adoption:
                    diff.already_present.append(session)
                    matched.add(adoption.scheduled_workout_id)
                elif not blocked:
                    diff.to_create.append(session)
                continue
            matched.add(workout.scheduled_workout_id)
        else:
            adoption, blocked = _match_remote(sync, session, calendar, links, keys, sid)
            if adoption:
                diff.already_present.append(session)
                matched.add(adoption.scheduled_workout_id)
            elif not blocked:
                diff.to_create.append(session)
    diff.extra_on_garmin = [w for w in calendar if w.scheduled_workout_id not in matched]
    return diff


def session_for_workout(user_id: str, workout_id: int) -> dict | None:
    if workout_id >= 9_000_000_000:
        return None
    from . import plan_store
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        columns = ", ".join(f"ps.{field.strip()}" for field in plan_store._COLUMNS.split(","))
        cur.execute(f"""SELECT {columns} FROM plan_session ps JOIN garmin_link gl
                    ON ps.user_id=gl.user_id AND ps.id=gl.session_id
                    WHERE ps.user_id=%s AND gl.workout_id=%s LIMIT 2""", [user_id, workout_id])
        matches = cur.fetchall()
        return plan_store._out(matches[0]) if len(matches) == 1 else None


def connection_metadata(user_id: str) -> dict:
    with db.connect() as conn:
        has_credentials, last_push_at = conn.execute(
            """SELECT EXISTS(SELECT 1 FROM garmin_credentials WHERE user_id = %s),
                      (SELECT max(updated_at) FROM garmin_link
                        WHERE user_id = %s AND status = 'ok' AND managed_token IS NOT NULL)""",
            [user_id, user_id],
        ).fetchone()
    return {"has_credentials": has_credentials, "last_push_at": last_push_at}


def mark_pending(user_id: str, session_ids: list[str]) -> None:
    """Compatibility for the former HTTP post-write middleware."""


def status(user_id: str, today: date_type | None = None) -> dict[str, Any]:
    """Per-session push state, including Garmin entries waiting to be removed."""
    today = today or _today()
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT ps.id, ps.date, ps.title, ps.sport, ps.description, ps.steps, ps.priority,
                      ps.min_duration_minutes, ps.short_variant, ps.is_short_active, ps.pool_length_m,
                      gl.status, gl.error, gl.updated_at, gl.workout_id, gl.pushed_hash, gl.garmin_date
               FROM plan_session ps
               JOIN user_training_plan utp ON utp.user_id = ps.user_id AND utp.id = ps.plan_id
               LEFT JOIN garmin_link gl ON gl.user_id = ps.user_id AND gl.session_id = ps.id
               WHERE ps.user_id = %s AND ps.date BETWEEN %s AND %s AND utp.is_active
               ORDER BY ps.date""",
            [user_id, today - timedelta(days=1), today + timedelta(days=WINDOW_DAYS)],
        )
        rows = cur.fetchall()
        cur.execute(
            """SELECT gl.session_id, gl.garmin_date, ps.id AS plan_id, ps.title, ps.date, gl.managed_token,
                      gl.status, gl.error, gl.move_date, gl.replacement, gl.pending_hash, gl.removal_started
               FROM garmin_link gl
               LEFT JOIN plan_session ps ON ps.user_id = gl.user_id AND ps.id = gl.session_id
               WHERE gl.user_id = %s""",
            [user_id],
        )
        linked = cur.fetchall()
    sync = GarminSync()
    sessions = []
    for r in rows:
        try:
            digest, error = _prepare(sync, r)[1], r["error"]
        except Exception:  # noqa: BLE001 - shown on this session alone
            digest, error = None, _unprepared(r)
        sent = (_successful(r["status"]) and r["workout_id"] and r["workout_id"] < 9_000_000_000
                and r["garmin_date"] == r["date"] and r["pushed_hash"] == digest)
        sessions.append({
            "session_id": str(r["id"]),
            "date": r["date"].isoformat(),
            "title": r["title"],
            "status": "failed" if digest is None else "ok" if sent else "failed" if r["status"] == "failed" else "pending",
            "error": error,
        })
    visible_ids = {s["session_id"] for s in sessions}
    for row in linked:
        sid = str(row["session_id"])
        if sid in visible_ids:
            continue
        # Existing historical sessions are intentionally retained by reconcile.
        if not _in_progress(row) and row["garmin_date"] is not None and row["garmin_date"] < _window(today)[0]:
            continue
        # The user's own workout, already on the session's day past the window: nothing to send.
        if (not _in_progress(row) and row["status"] == "adopted" and row["date"] == row["garmin_date"]
                and row["garmin_date"] > _window(today)[1]):
            continue
        sessions.append({
            "session_id": sid,
            "date": row["garmin_date"].isoformat() if row["garmin_date"] else "",
            "title": row["title"] or "Seduta rimossa",
            "status": "failed" if row["status"] == "failed" else "pending",
            "error": row["error"],
            "removing": not (row.get("move_date") and not row.get("managed_token") and row.get("date") == row["move_date"]),
        })
    counts = {k: sum(1 for s in sessions if s["status"] == k) for k in ("ok", "pending", "failed")}
    with _lock:
        run_error = _run_errors.get(user_id)
    return {"running": is_running(user_id), "counts": counts, "sessions": sessions, "run_error": run_error}


# One physical PostgreSQL session holds the lock across remote calls. The main ORM
# pool can be in transaction mode, so it is never used for a session advisory lock.
def sync_lock(user_id: str):
    return db.advisory_session_lock(f"passo-garmin:{user_id}", url=os.getenv("PASSO_GARMIN_LOCK_DATABASE_URL"))


_lock = threading.Lock()
_run_errors: dict[str, str] = {}


def record_run_error(user_id: str, error: Exception | str | None) -> None:
    with _lock:
        if error is None:
            _run_errors.pop(user_id, None)
        else:
            _run_errors[user_id] = (
                error if isinstance(error, str) else "Impossibile avviare l’invio a Garmin"
            )[:MAX_ERROR_LENGTH]


def is_running(user_id: str) -> bool:
    from .api.jobs import job_store
    return job_store.running(user_id)


def run_for(user_id: str, open_sync) -> None:
    """Compatibility for the old middleware while it is removed from the API."""
