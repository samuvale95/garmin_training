"""The plan's sessions, owned by the server.

Before this, the plan was one JSON array inside `user_plan` that the web client rewrote
whole on every edit, with sessions known only by their position in the list. That was
fine with one writer. Phase 2 adds a second -- an AI that generates and adapts the plan
from the server -- and with two writers a whole-list rewrite from either side silently
undoes the other, while an index stops meaning the same session the moment anything is
inserted or removed.

So each session is a row with a stable id, and two facts about its history:

- **origin** -- `import` (from a YAML file), `manual` (created in the app), `ai`.
- **locked** -- set as soon as the user creates, edits or moves a session.

The rule the product rests on -- *manual edits always win* -- is enforced here, not in
the routes: `by_user=False` writes to a locked session raise, and the only bulk path for
non-user writers, `replace_unlocked`, leaves locked sessions alone and reports what it
could not write. Whatever writes the plan next cannot forget the rule, because there is
no way around it.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field
from datetime import date as date_type
from typing import Any, Iterable, Literal
from uuid import UUID

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import admins, db, stored_session
from .models import DEFAULT_PACE_TOLERANCE_SECONDS, MAX_REPETITIONS, sport_from_garmin_key

logger = logging.getLogger(__name__)

Origin = Literal["import", "mcp", "manual", "ai"]
ORIGINS: tuple[str, ...] = ("import", "mcp", "manual", "ai")

SCHEMA = """
CREATE TABLE IF NOT EXISTS plan_session (
    user_id      TEXT NOT NULL,
    id           UUID NOT NULL DEFAULT gen_random_uuid(),
    date         DATE NOT NULL,
    position     INTEGER NOT NULL DEFAULT 0,
    sport        TEXT NOT NULL,
    title        TEXT NOT NULL,
    description  TEXT,
    steps        JSONB NOT NULL,
    origin       TEXT NOT NULL,
    locked       BOOLEAN NOT NULL DEFAULT FALSE,
    plan_id      TEXT NOT NULL DEFAULT 'default',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS plan_session_day_idx ON plan_session (user_id, date, position);
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS plan_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'flexible';
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS min_duration_minutes REAL DEFAULT NULL;
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS short_variant JSONB DEFAULT NULL;
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS is_short_active BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS pool_length_m REAL DEFAULT NULL;
ALTER TABLE plan_session ADD COLUMN IF NOT EXISTS manual_request_fingerprint BYTEA;
CREATE INDEX IF NOT EXISTS plan_session_plan_idx ON plan_session (user_id, plan_id);

ALTER TABLE user_plan ADD COLUMN IF NOT EXISTS sessions_migrated BOOLEAN NOT NULL DEFAULT FALSE;
"""

# One-time copy of the old JSON array into rows, one transaction per user (see
# `ensure_schema`). Everything that was in a plan before this change came from a YAML
# import or was edited in the app with no record of it, so it all lands as `import`,
# unlocked: the AI may adapt it, which is what the user asked for of the old plan.
_COPY_ONE = """
INSERT INTO plan_session (
    user_id,id,date,position,sport,title,description,steps,origin,locked,plan_id,
    priority,min_duration_minutes,short_variant,is_short_active,pool_length_m
) VALUES (%s, coalesce(%s::uuid, gen_random_uuid()), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
"""


def _legacy_values(element: Any, ordinal: int) -> dict:
    """One element of the old array as a row. Raises ValueError, TypeError, KeyError or
    AttributeError for anything the app could not read back as a session."""
    from .plan_generator import session_from_dict  # local: it imports this module

    if not all(isinstance(element.get(key), str) and element[key].strip() for key in ("date", "sport", "title")):
        raise ValueError("date, sport o titolo mancanti")
    steps = element.get("steps") if element.get("steps") is not None else []
    variant = element.get("short_variant")
    if not isinstance(steps, list) or not isinstance(element.get("description"), (str, type(None))):
        raise ValueError("fasi o descrizione non valide")
    minimum, pool = (
        None if element.get(key) is None else float(element[key]) for key in ("min_duration_minutes", "pool_length_m")
    )
    session_from_dict({**element, "steps": steps, "short_variant": variant})
    try:
        legacy_id = str(UUID(element["id"]))
    except (KeyError, ValueError, TypeError, AttributeError):
        legacy_id = None
    position = element.get("position")
    plan_id = element.get("plan_id")
    return {
        "id": legacy_id,
        "date": date_type.fromisoformat(element["date"]).isoformat(),
        "position": int(position) if position is not None else ordinal,
        "sport": element["sport"],
        "title": element["title"],
        "description": element.get("description"),
        "steps": steps,
        "origin": element["origin"] if element.get("origin") in ORIGINS else "import",
        "locked": element.get("locked") is True,
        "plan_id": plan_id if isinstance(plan_id, str) and plan_id else "default",
        "priority": element["priority"] if element.get("priority") in ("key", "flexible") else "flexible",
        "min_duration_minutes": minimum,
        "short_variant": variant or None,
        "is_short_active": bool(variant) and element.get("is_short_active") is True,
        "pool_length_m": pool,
    }


def _migrate_user(conn, user_id: str, sessions: list) -> None:
    """Copy what can be read, skip what cannot, repeat nothing that is already a row.

    The old row is left exactly as it was, so a skipped element is never lost.
    """
    existing = conn.execute(
        "SELECT id::text, date::text, sport, title FROM plan_session WHERE user_id = %s", [user_id]
    ).fetchall()
    stored_ids = {row[0] for row in existing}
    stored_contents = {row[1:] for row in existing}
    copied_ids: set[str] = set()
    for ordinal, element in enumerate(sessions, 1):
        try:
            row = _legacy_values(element, ordinal)
            if row["id"] in stored_ids or (row["date"], row["sport"], row["title"]) in stored_contents:
                continue
            if row["id"] in copied_ids:
                row["id"] = None  # two elements of the old array sharing one id
            with conn.transaction():
                conn.execute(_COPY_ONE, [
                    user_id, row["id"], row["date"], row["position"], row["sport"], row["title"],
                    row["description"], Jsonb(row["steps"]), row["origin"], row["locked"], row["plan_id"],
                    row["priority"], row["min_duration_minutes"],
                    Jsonb(row["short_variant"]) if row["short_variant"] else None,
                    row["is_short_active"], row["pool_length_m"],
                ])
            if row["id"]:
                copied_ids.add(row["id"])
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError, psycopg.Error) as exc:
            logger.warning("Seduta %d del piano precedente di %s non copiata (%s): resta in user_plan",
                           ordinal, user_id, type(exc).__name__)


_COLUMNS = (
    "id, date, position, sport, title, description, steps, origin, locked, plan_id, "
    "priority, min_duration_minutes, short_variant, is_short_active, pool_length_m"
)


class SessionNotFound(Exception):
    pass


class SessionLocked(Exception):
    """A non-user writer tried to change a session the user has claimed."""


class PlanChanged(Exception):
    """The sessions a writer planned around changed before it wrote (see `snapshot`)."""


@dataclass
class ReplaceResult:
    written: list[dict] = field(default_factory=list)
    # Proposed sessions not written because a locked session holds that day and sport.
    conflicts: list[dict] = field(default_factory=list)


def ensure_schema() -> None:
    def ddl(conn):
        conn.execute(SCHEMA)
        admins.restrict_api_tables(conn, "plan_session")

    db.schema_step("plan-store-schema", ddl)
    with db.connect() as conn:
        users = [row[0] for row in conn.execute("SELECT user_id FROM user_plan WHERE NOT sessions_migrated")]
    for user_id in users:
        with db.connect() as conn, conn.transaction():
            conn.execute("SELECT pg_advisory_xact_lock(730297432560)")
            # Re-checked inside the transaction: two processes starting at once must not
            # both copy the same plan.
            pending = conn.execute(
                "SELECT sessions FROM user_plan WHERE user_id = %s AND NOT sessions_migrated FOR UPDATE", [user_id]
            ).fetchone()
            if pending is None:
                continue
            if not isinstance(pending[0], list):
                # Nothing that can be copied: left unmarked, for a hand repair to be picked up.
                logger.warning("Piano precedente di %s non leggibile: resta in user_plan", user_id)
                continue
            _migrate_user(conn, user_id, pending[0])
            conn.execute("UPDATE user_plan SET sessions_migrated = TRUE WHERE user_id = %s", [user_id])

    with db.connect() as conn, conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(730297432560)")
        conn.execute("""
            INSERT INTO user_training_plan(user_id,id,name,sports,is_active,imported_at)
            SELECT ps.user_id,ps.plan_id,
                   CASE WHEN ps.plan_id='default' THEN 'Piano Principale' ELSE 'Piano ' || ps.plan_id END,
                   jsonb_agg(DISTINCT ps.sport),TRUE,now()::text
            FROM plan_session ps
            WHERE NOT EXISTS (SELECT 1 FROM user_training_plan p WHERE p.user_id=ps.user_id AND p.id=ps.plan_id)
            GROUP BY ps.user_id,ps.plan_id
            ON CONFLICT (user_id,id) DO NOTHING
        """)


def _unreadable(row: dict) -> str | None:
    return stored_session.problem(row["steps"], row.get("short_variant"), row.get("id"))


def _finite(value):
    return value if value is None or math.isfinite(value) else None


def _out(row: dict) -> dict:
    """A row as the `TrainingSession`-shaped dict the API and the web client use.

    Unreadable steps come out empty, with a `warning`, and the session counts as locked:
    no planner may replace what only the row still holds.
    """
    broken = _unreadable(row)
    return {
        "id": str(row["id"]),
        "date": row["date"].isoformat(),
        "sport": sport_from_garmin_key(row["sport"]),  # the row keeps what was written
        "title": row["title"],
        "description": row["description"],
        "steps": [] if broken else row["steps"] or [],
        "warning": stored_session.WARNING if broken else None,
        "origin": row["origin"],
        "locked": True if broken else row["locked"],
        "plan_id": row.get("plan_id") or "default",
        "priority": row.get("priority") if row.get("priority") == "key" else "flexible",
        "min_duration_minutes": _finite(row.get("min_duration_minutes")),
        "short_variant": None if broken else row.get("short_variant"),
        "is_short_active": False if broken else bool(row.get("is_short_active", False)),
        "pool_length_m": _finite(row.get("pool_length_m")),
    }


def list_sessions(user_id: str, plan_id: str | None = None, only_active: bool = False) -> list[dict]:
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        if plan_id is not None and not only_active:
            cur.execute(
                f"SELECT {_COLUMNS} FROM plan_session WHERE user_id = %s AND plan_id = %s ORDER BY date, position, id",
                [user_id, plan_id],
            )
        elif only_active:
            ps_columns = ", ".join(f"ps.{col.strip()}" for col in _COLUMNS.split(","))
            cur.execute(
                f"""SELECT {ps_columns}
                    FROM plan_session ps
                    JOIN user_training_plan utp ON utp.user_id = ps.user_id AND utp.id = ps.plan_id
                    WHERE ps.user_id = %s AND utp.is_active = TRUE
                      AND (%s::text IS NULL OR ps.plan_id = %s)
                    ORDER BY ps.date, ps.position, ps.id""",
                [user_id, plan_id, plan_id],
            )
        else:
            cur.execute(
                f"SELECT {_COLUMNS} FROM plan_session WHERE user_id = %s ORDER BY date, position, id",
                [user_id],
            )
        return [_out(row) for row in cur.fetchall()]


def _next_position(cur, user_id: str, day: str) -> int:
    cur.execute(
        "SELECT coalesce(max(position), 0) + 1 AS next FROM plan_session WHERE user_id = %s AND date = %s",
        [user_id, day],
    )
    return cur.fetchone()["next"]


def create_session(user_id: str, session: dict, *, origin: Origin, plan_id: str | None = None) -> dict:
    """Low-level writer used by legacy internal callers and fixtures."""
    actual_plan_id = plan_id or session.get("plan_id") or "default"
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(730297432560)")
        return _insert_session(cur, user_id, session, origin=origin, plan_id=actual_plan_id)


def _insert_session(cur, user_id: str, session: dict, *, origin: Origin, plan_id: str,
                    manual_request_fingerprint: bytes | None = None) -> dict:
    position = _next_position(cur, user_id, session["date"])
    cur.execute(
        f"""INSERT INTO plan_session (user_id, id, date, position, sport, title, description, steps, origin, locked, plan_id, priority, min_duration_minutes, short_variant, is_short_active, pool_length_m, manual_request_fingerprint)
            VALUES (%s, coalesce(%s::uuid, gen_random_uuid()), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING {_COLUMNS}""",
        [
            user_id,
            session.get("id"),
            session["date"],
            position,
            session["sport"],
            session["title"],
            session.get("description"),
            Jsonb(session.get("steps") or []),
            origin,
            origin == "manual",
            plan_id,
            session.get("priority") or "flexible",
            session.get("min_duration_minutes"),
            Jsonb(session.get("short_variant")) if session.get("short_variant") else None,
            bool(session.get("is_short_active", False)),
            session.get("pool_length_m"),
            manual_request_fingerprint,
        ],
    )
    return _out(cur.fetchone())


_EDITABLE = (
    "date",
    "sport",
    "title",
    "description",
    "steps",
    "plan_id",
    "priority",
    "min_duration_minutes",
    "short_variant",
    "is_short_active",
    "pool_length_m",
)


def update_session(user_id: str, session_id: str, changes: dict, *, by_user: bool) -> dict:
    """Change some fields of one session.

    A user write locks the session -- editing or moving it is the user claiming it --
    unless the change *is* the user unlocking it (`locked: False`). A non-user write to
    a locked session raises `SessionLocked`.
    """
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(730297432560)")
        current = _locked_session(cur, user_id, session_id)
        if current["locked"] and not by_user:
            raise SessionLocked(session_id)
        return _update_session(cur, user_id, session_id, changes, by_user=by_user)


def _locked_session(cur, user_id: str, session_id: str) -> dict:
    cur.execute(f"SELECT {_COLUMNS} FROM plan_session WHERE user_id=%s AND id=%s FOR UPDATE",
                [user_id, session_id])
    row = cur.fetchone()
    if row is None:
        raise SessionNotFound(session_id)
    return _out(row)


def _update_session(cur, user_id: str, session_id: str, changes: dict, *, by_user: bool) -> dict:
    cur.execute("SELECT id, steps, short_variant FROM plan_session WHERE user_id=%s AND id=%s",
                [user_id, session_id])
    stored = cur.fetchone()
    if stored and _unreadable(stored):
        changes = _repair(stored, changes)
    assignments: list[str] = []
    values: list[Any] = []
    for key in _EDITABLE:
        if key in changes:
            assignments.append(f"{key} = %s")
            if key in ("steps", "short_variant"):
                values.append(Jsonb(changes[key]) if changes[key] is not None else None)
            else:
                values.append(changes[key])
    if "date" in changes:
        assignments.append("position = %s")
        values.append(_next_position(cur, user_id, changes["date"]))

    if by_user:
        unlocking = changes.get("locked") is False and not any(key in changes for key in _EDITABLE)
        assignments.append("locked = %s")
        values.append(not unlocking)

    assignments.append("updated_at = now()")
    cur.execute(
        f"UPDATE plan_session SET {', '.join(assignments)} WHERE user_id = %s AND id = %s RETURNING {_COLUMNS}",
        [*values, user_id, session_id],
    )
    return _out(cur.fetchone())


def _repair(stored: dict, changes: dict) -> dict:
    """A client only ever saw an unreadable session as empty, so sending that emptiness
    back must not erase the row. New steps replace the broken ones."""
    if not changes.get("steps"):
        return {key: value for key, value in changes.items()
                if key not in ("steps", "short_variant", "is_short_active") or (key == "short_variant" and value)}
    if stored_session.variant_problem(stored["short_variant"]):
        return {"short_variant": None, "is_short_active": False, **changes}
    return changes


def delete_session(user_id: str, session_id: str, *, by_user: bool) -> None:
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(730297432560)")
        cur.execute(
            "SELECT locked FROM plan_session WHERE user_id = %s AND id = %s FOR UPDATE", [user_id, session_id]
        )
        current = cur.fetchone()
        if current is None:
            raise SessionNotFound(session_id)
        if current["locked"] and not by_user:
            raise SessionLocked(session_id)
        cur.execute("DELETE FROM plan_session WHERE user_id = %s AND id = %s", [user_id, session_id])


def _snapshot(cur, user_id: str, start: date_type, end: date_type) -> dict[str, str]:
    cur.execute("SELECT pg_advisory_xact_lock(730297432560)")
    # A hash of the content, not `updated_at`: two writes in one transaction share a
    # `now()`, and what matters is whether the session is different, not when it changed.
    cur.execute(
        "SELECT id, md5(row(date, position, sport, title, description, steps, locked, plan_id, priority, "
        "min_duration_minutes, short_variant, is_short_active, pool_length_m)::text) AS content "
        "FROM plan_session WHERE user_id = %s AND date BETWEEN %s AND %s FOR UPDATE",
        [user_id, start, end],
    )
    return {str(row["id"]): row["content"] for row in cur.fetchall()}


def snapshot(user_id: str, start: date_type, end: date_type) -> dict[str, str]:
    """Every session in `[start, end]` by id, with a fingerprint of its content.

    Taken by a slow writer (the plan generator waits on a model for up to minutes) before
    it reads the plan, and handed back to `replace_unlocked`: if the user edited, moved,
    added or deleted a session in the range meanwhile, the write is refused instead of
    landing on a plan it was not checked against.
    """
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        return _snapshot(cur, user_id, start, end)


def replace_unlocked(
    user_id: str,
    start: date_type,
    end: date_type,
    sessions: Iterable[dict],
    *,
    origin: Origin = "ai",
    expected: tuple[date_type, date_type, dict[str, str]] | None = None,
    plan_id: str = "default",
    sports: tuple[str, ...] | None = None,
) -> ReplaceResult:
    """The one path for non-user writers: swap the unlocked sessions of `[start, end]`.

    One transaction. Locked sessions in the range stay exactly as they are; a proposed
    session on the same day and sport as a locked one is not written and is returned as
    a conflict, so the caller can say what it wanted and why it did not happen.

    With `expected` (`(from, to, snapshot(user_id, from, to))`), raises `PlanChanged`
    and writes nothing when the sessions of that range are no longer what the snapshot
    saw. The rows are locked while comparing, so no user write can slip in between the
    check and the replace. With `sports`, only the sessions of those sports are swapped.
    A session may carry the `id` and `origin` it had, to be put back as it was.
    """
    with db.connect() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(730297432560)")
        return _replace_unlocked(cur, user_id, start, end, sessions, origin=origin, expected=expected,
                                 plan_id=plan_id, sports=sports)


def _replace_unlocked(cur, user_id, start, end, sessions, *, origin, expected, plan_id, sports):
    result = ReplaceResult()
    if expected is not None:
        since, until, seen = expected
        if _snapshot(cur, user_id, since, until) != seen:
            raise PlanChanged(user_id)
    cur.execute(
        "SELECT id, date, sport, locked, steps, short_variant FROM plan_session "
        "WHERE user_id = %s AND plan_id = %s AND date BETWEEN %s AND %s FOR UPDATE",
        [user_id, plan_id, start, end],
    )
    claimed, swapped = set(), []
    for row in cur.fetchall():
        sport = sport_from_garmin_key(row["sport"])
        if row["locked"] or _unreadable(row):
            claimed.add((row["date"].isoformat(), sport))
        elif sports is None or sport in sports:
            swapped.append(row["id"])
    cur.execute("DELETE FROM plan_session WHERE user_id = %s AND id = ANY(%s)", [user_id, swapped])
    for session in sessions:
        day = session["date"]
        if not start.isoformat() <= day <= end.isoformat():
            raise ValueError(f"session on {day} is outside {start}..{end}")
        if (day, session["sport"]) in claimed:
            result.conflicts.append(session)
            continue
        sess_plan_id = session.get("plan_id") or plan_id
        cur.execute(
            f"""INSERT INTO plan_session (user_id, id, date, position, sport, title, description, steps, origin, locked, plan_id, priority, min_duration_minutes, short_variant, is_short_active, pool_length_m)
                VALUES (%s, coalesce(%s::uuid, gen_random_uuid()), %s, %s, %s, %s, %s, %s, %s, FALSE, %s, %s, %s, %s, %s, %s) RETURNING {_COLUMNS}""",
            [
                user_id,
                session.get("id"),
                day,
                _next_position(cur, user_id, day),
                session["sport"],
                session["title"],
                session.get("description"),
                Jsonb(session.get("steps") or []),
                session["origin"] if session.get("origin") in ORIGINS else origin,
                sess_plan_id,
                session.get("priority") or "flexible",
                session.get("min_duration_minutes"),
                Jsonb(session.get("short_variant")) if session.get("short_variant") else None,
                bool(session.get("is_short_active", False)),
                session.get("pool_length_m"),
            ],
        )
        result.written.append(_out(cur.fetchone()))
    return result


def delete_plan_sessions(user_id: str, plan_id: str) -> None:
    with db.connect() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM plan_session WHERE user_id = %s AND plan_id = %s", [user_id, plan_id])


def _halved_reps(block: dict, sport: str) -> int:
    """Half the repetitions, within today's limits. A block holding a value that stands only
    because it is saved keeps them: in a block of another size it would be new."""
    from .programs import within_limits

    reps = int(block["reps"])
    if not all(within_limits(step, sport) for step in block.get("steps") or []):
        return reps
    return min(MAX_REPETITIONS, max(2, round(reps / 2)))


def generate_fallback_short_variant(row: dict) -> dict:
    sport = (row.get("sport") or "running").lower()
    # Saved titles, repetitions and paces can be over today's limits: what is made up
    # here has to be within them.
    title = (row.get("title") or "Allenamento")[:180]
    raw_steps = row.get("steps") or []

    # Check for repeat blocks in raw steps
    has_repeats = any(isinstance(s, dict) and s.get("reps") for s in raw_steps)
    if sport == "running" and has_repeats:
        short_steps = []
        for s in raw_steps:
            if isinstance(s, dict) and s.get("reps"):
                short_steps.append({**s, "reps": _halved_reps(s, sport)})
            elif isinstance(s, dict) and s.get("type") in ("warmup", "cooldown"):
                val = s.get("duration_value")
                if isinstance(val, (int, float)) and s.get("duration_type") == "time":
                    short_steps.append({**s, "duration_value": min(1440, max(5, round(val * 0.7)))})
                else:
                    short_steps.append(s)
            else:
                short_steps.append(s)
        return {
            "title": f"{title} (ridotta)",
            "description": "Versione salva-tempo: serie dimezzate per preservare la qualità aerobica in metà tempo.",
            "steps": short_steps,
        }

    if sport == "running":
        dur = 0
        target_pace = None
        for s in raw_steps:
            if isinstance(s, dict):
                if s.get("duration_type") == "time" and isinstance(s.get("duration_value"), (int, float)):
                    dur += s["duration_value"]
                elif s.get("duration_type") == "distance" and isinstance(s.get("duration_value"), (int, float)):
                    dur += s["duration_value"] * 5.5
                if s.get("target_pace") and not target_pace:
                    target_pace = s["target_pace"]

        short_min = 25 if dur <= 40 else 30
        short_step = {"type": "interval", "duration_type": "time", "duration_value": short_min}
        if isinstance(target_pace, dict):  # the stored shape
            slow, fast = target_pace["slower_sec_per_km"], target_pace["faster_sec_per_km"]
            if slow == fast:  # widened as a single pace is on the way in
                slow, fast = slow + DEFAULT_PACE_TOLERANCE_SECONDS, fast - DEFAULT_PACE_TOLERANCE_SECONDS
            target_pace = ({"slower_sec_per_km": slow, "faster_sec_per_km": fast}
                           if 0 < fast < slow <= 3600 else None)
        if target_pace:
            short_step["target_pace"] = target_pace
        return {
            "title": f"{title} (ridotta {short_min}')",
            "description": f"Versione salva-tempo: stimolo aerobico preservato in {short_min} minuti.",
            "steps": [short_step],
        }

    if sport in ("calisthenics", "strength_training"):
        short_steps = []
        if raw_steps:
            for s in raw_steps[:4]:
                if isinstance(s, dict) and s.get("reps"):
                    short_steps.append({**s, "reps": _halved_reps(s, sport)})
                else:
                    short_steps.append(s)
        if not short_steps:
            short_steps = [{"type": "interval", "duration_type": "time", "duration_value": 25}]
        return {
            "title": f"{title} (express 25')",
            "description": "Versione salva-tempo: serie condensate e recuperi ridotti in circa 25 minuti.",
            "steps": short_steps,
        }

    if sport == "cycling":
        return {
            "title": f"{title} (ridotta 30')",
            "description": "Versione salva-tempo: 30 minuti agili Z2 per attivare il metabolismo senza affaticare.",
            "steps": [{"type": "interval", "duration_type": "time", "duration_value": 30}],
        }

    return {
        "title": f"{title} (ridotta 25')",
        "description": "Versione salva-tempo compatta da 25 minuti.",
        "steps": [{"type": "interval", "duration_type": "time", "duration_value": 25}],
    }


def toggle_short_variant(user_id: str, session_id: str) -> dict:
    """Toggle the effective variant, generating a compact version if necessary."""
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(730297432560)")
        row = _locked_session(cur, user_id, session_id)
        if row["warning"]:  # A generated version would overwrite the stored one.
            from .programs import PlanningError
            raise PlanningError(row["warning"], 422)
        changes = {"is_short_active": not row["is_short_active"]}
        if not row["short_variant"]:
            changes["short_variant"] = generate_fallback_short_variant(row)
        from .programs import held_by, validate_sessions
        # What the session already holds, also where the generated version copies it, stays.
        validate_sessions([{**row, **changes}], saved=held_by(row))
        return _update_session(cur, user_id, session_id, changes, by_user=True)


def import_sessions(
    user_id: str,
    sessions: Iterable[dict],
    plan_id: str = "default",
    mode: str = "replace",  # "replace" | "merge" | "new_plan"
) -> list[dict]:
    """Import sessions into the plan:
    - 'replace': wipes existing sessions for this plan_id and inserts the new ones.
    - 'merge': keeps non-overlapping or locked sessions, replacing only unlocked matching (date, sport).
    - 'new_plan': inserts all sessions under the specified plan_id.
    """
    with db.connect() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        if mode in ("replace", "new_plan"):
            cur.execute("DELETE FROM plan_session WHERE user_id = %s AND plan_id = %s", [user_id, plan_id])
        elif mode == "merge":
            incoming_keys = {(s["date"], s["sport"]) for s in sessions}
            for day, sport in incoming_keys:
                cur.execute(
                    "DELETE FROM plan_session WHERE user_id = %s AND plan_id = %s AND date = %s AND sport = %s AND NOT locked",
                    [user_id, plan_id, day, sport],
                )

        written = []
        for position, session in enumerate(sessions, start=1):
            sess_plan_id = session.get("plan_id") or plan_id
            is_locked = bool(session.get("locked", False))
            cur.execute(
                f"""INSERT INTO plan_session (user_id, date, position, sport, title, description, steps, origin, locked, plan_id, priority, min_duration_minutes, short_variant, is_short_active, pool_length_m)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, 'import', %s, %s, %s, %s, %s, %s, %s) RETURNING {_COLUMNS}""",
                [
                    user_id,
                    session["date"],
                    position,
                    session["sport"],
                    session["title"],
                    session.get("description"),
                    Jsonb(session.get("steps") or []),
                    is_locked,
                    sess_plan_id,
                    session.get("priority") or "flexible",
                    session.get("min_duration_minutes"),
                    Jsonb(session.get("short_variant")) if session.get("short_variant") else None,
                    bool(session.get("is_short_active", False)),
                session.get("pool_length_m"),
                ],
            )
            written.append(_out(cur.fetchone()))
        cur.execute("UPDATE user_plan SET sessions_migrated = TRUE WHERE user_id = %s", [user_id])
    return written
