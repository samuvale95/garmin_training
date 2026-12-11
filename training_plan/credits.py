"""AI credits: how many model-written things each athlete gets, and when they come back.

Two allowances, each with its own period, both in Europe/Rome time:

- `plan` -- one custom AI plan per calendar month (`POST /plan/drafts/{id}/generate`).
- `edits` -- three AI session edits per ISO week (`POST /plan/session-variant` when the
  model writes the variant).

Rule-based features cost nothing and are never blocked here; admins are never limited
(their use is still recorded, so the numbers stay honest).

A credit is spent only on success, and the check is race-free. Both come from one
mechanism, a *reservation*: `reserve` takes a per-user advisory lock, counts what is used
plus what is in flight, refuses with `QuotaExhausted` when that reaches the limit, and
otherwise inserts a `reserved` row. The caller then `settle`s it -- `used` when the model
delivered, deleted when it failed or fell back to the rules. Two generations started at
once cannot both squeeze under the limit, and a crash between the two steps costs
nothing: a reservation older than `RESERVATION_TTL` stops counting.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date as date_type
from datetime import datetime, time, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from . import admins, db

Kind = Literal["plan", "edits"]

TZ = ZoneInfo("Europe/Rome")
LIMITS: dict[str, int] = {"plan": 1, "edits": 3}
# Longer than any generation is allowed to run (the draft job lease is shorter).
RESERVATION_TTL = timedelta(minutes=30)

SCHEMA = """
CREATE TABLE IF NOT EXISTS ai_credit_use (
    id          BIGSERIAL PRIMARY KEY,
    user_id     TEXT NOT NULL,
    kind        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'reserved',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    charged_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_credit_use_user_kind ON ai_credit_use(user_id, kind, created_at);
"""


class QuotaExhausted(Exception):
    def __init__(self, kind: str, resets_at: datetime) -> None:
        super().__init__(f"Crediti AI '{kind}' esauriti fino a {resets_at.isoformat()}")
        self.kind = kind
        self.resets_at = resets_at


@dataclass(frozen=True)
class Reservation:
    id: int
    kind: str


def ensure_schema() -> None:
    with db.connect() as conn:
        conn.execute(SCHEMA)


def _midnight(day: date_type) -> datetime:
    return datetime.combine(day, time(0, 0), tzinfo=TZ)


def period(kind: str, now: datetime) -> tuple[datetime, datetime]:
    """[start, reset) of the period `now` falls in, as Europe/Rome-aware datetimes."""
    local = now.astimezone(TZ).date()
    if kind == "plan":
        start = local.replace(day=1)
        end = (start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1))
    elif kind == "edits":
        start = local - timedelta(days=local.weekday())
        end = start + timedelta(days=7)
    else:
        raise ValueError(f"unknown credit kind {kind!r}")
    return _midnight(start), _midnight(end)


def count_active(rows, kind: str, now: datetime) -> int:
    """How many of `rows` (status, created_at, charged_at) weigh on the allowance now:
    credits spent in the current period, plus reservations still in flight."""
    start, end = period(kind, now)
    stale_before = now - RESERVATION_TTL
    count = 0
    for status, created_at, charged_at in rows:
        if status == "used" and charged_at is not None and start <= charged_at < end:
            count += 1
        elif status == "reserved" and created_at > stale_before:
            count += 1
    return count


def _count(cur, user_id: str, kind: str, now: datetime) -> int:
    # The SQL only narrows the rows; `count_active` decides, so the rule is testable.
    start, _ = period(kind, now)
    cur.execute(
        """SELECT status, created_at, charged_at FROM ai_credit_use
           WHERE user_id = %s AND kind = %s AND (charged_at >= %s OR created_at > %s)""",
        [user_id, kind, start, now - RESERVATION_TTL],
    )
    return count_active(cur.fetchall(), kind, now)


def used(user_id: str, kind: str, now: datetime | None = None) -> int:
    with db.connect() as conn, conn.cursor() as cur:
        return _count(cur, user_id, kind, now or datetime.now(timezone.utc))


def reserve(user_id: str, kind: str, *, unlimited: bool = False, now: datetime | None = None) -> Reservation:
    now = now or datetime.now(timezone.utc)
    with db.connect() as conn, conn.transaction(), conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"ai_credit:{user_id}:{kind}"])
        if not unlimited and _count(cur, user_id, kind, now) >= LIMITS[kind]:
            raise QuotaExhausted(kind, period(kind, now)[1])
        cur.execute(
            "INSERT INTO ai_credit_use (user_id, kind, created_at) VALUES (%s, %s, %s) RETURNING id",
            [user_id, kind, now],
        )
        return Reservation(id=int(cur.fetchone()[0]), kind=kind)


def settle(reservation: Reservation, success: bool, *, now: datetime | None = None) -> None:
    """Spend the credit (`success`) or give it back. Idempotent for a given outcome."""
    with db.connect() as conn:
        if success:
            conn.execute(
                "UPDATE ai_credit_use SET status = 'used', charged_at = %s WHERE id = %s AND status = 'reserved'",
                [now or datetime.now(timezone.utc), reservation.id],
            )
        else:
            conn.execute("DELETE FROM ai_credit_use WHERE id = %s AND status = 'reserved'", [reservation.id])


def is_unlimited(user_id: str, email: str | None) -> bool:
    return admins.is_admin(user_id, email)


def reserve_for(user_id: str, email: str | None, kind: str) -> Reservation:
    """`reserve`, with the admin bypass decided here so every guarded route agrees."""
    return reserve(user_id, kind, unlimited=is_unlimited(user_id, email))


def summary(user_id: str, email: str | None, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    out: dict = {"unlimited": is_unlimited(user_id, email)}
    for kind, limit in LIMITS.items():
        out[kind] = {"used": used(user_id, kind, now), "limit": limit, "resets_at": period(kind, now)[1]}
    return out
