"""The four notifications of the settings screen, sent by Web Push.

Run by cron (`python -m training_plan.notifications`, every five minutes). It reads only
the database: subscriptions, preferences (`user_settings`), sessions of the active
programs, activities already imported, adaptations.

- **reminder**: at the chosen time. A time from noon on means the day before the session,
  an earlier one the morning of the session.
- **checkin**: a run of today has arrived and the day has no check-in.
- **weekly_summary**: Sunday evening.
- **plan_changes**: an adaptation proposed or applied in the last hours.

Never twice: `notification_log` has one row per (user, kind, ref), inserted before
sending, so of two concurrent runs only one sends. Never late: each kind has a short
window, and what falls outside it is dropped. Texts carry no health data and no session
titles (those are free text): a lock screen is not private.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
from collections import Counter
from dataclasses import dataclass
from datetime import date as date_type
from datetime import datetime, time, timedelta, timezone
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from psycopg.rows import dict_row

from . import admins, athlete, db, webpush
from .intensity import RUNNING_SPORTS

logger = logging.getLogger(__name__)

SCHEMA = """
CREATE TABLE IF NOT EXISTS push_subscription (
    user_id         TEXT NOT NULL,
    id              UUID NOT NULL DEFAULT gen_random_uuid(),
    endpoint        TEXT NOT NULL,
    p256dh          TEXT NOT NULL,
    auth            TEXT NOT NULL,
    label           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_success_at TIMESTAMPTZ,
    PRIMARY KEY (user_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS push_subscription_endpoint_idx ON push_subscription (endpoint);
CREATE TABLE IF NOT EXISTS notification_log (
    user_id     TEXT NOT NULL,
    kind        TEXT NOT NULL,
    ref         TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'sending',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind, ref)
);
"""

MAX_DEVICES = 10
# How long after its time a scheduled notification is still worth sending.
WINDOW = timedelta(minutes=30)
WEEKLY_AT = time(19, 0)
# Event notifications (check-in, plan changes) stay quiet at night.
DAYTIME = (time(7, 0), time(22, 0))
ARRIVAL_WINDOW = timedelta(hours=2)
CHANGE_WINDOW = timedelta(hours=6)
TEST_COOLDOWN_S = 20
LOG_KEPT = timedelta(days=60)


class Unavailable(Exception):
    """The server has no usable VAPID keys."""


class SubscriptionTaken(Exception):
    pass


class TooSoon(Exception):
    pass


@dataclass(frozen=True)
class Notice:
    kind: str
    ref: str
    title: str
    body: str
    url: str
    ttl: int


def ensure_schema() -> None:
    with db.connect() as conn:
        conn.execute(SCHEMA)
        admins.restrict_api_tables(conn, "push_subscription", "notification_log")


def timezone_rome() -> ZoneInfo:
    return ZoneInfo(os.getenv("PASSO_TZ", "Europe/Rome"))


# ---- subscriptions ---------------------------------------------------------------------------


def endpoint_hash(endpoint: str) -> str:
    """How a browser recognises its own row without the server sending endpoints back."""
    return hashlib.sha256(endpoint.encode("utf-8")).hexdigest()


def _device(row: dict) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "label": row["label"],
        "created_at": row["created_at"],
        "last_success_at": row["last_success_at"],
        "endpoint_hash": endpoint_hash(row["endpoint"]),
    }


def config(user_id: str) -> dict[str, Any]:
    vapid = webpush.vapid_from_env()
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "SELECT id, endpoint, label, created_at, last_success_at FROM push_subscription "
            "WHERE user_id = %s ORDER BY created_at, id",
            [user_id],
        )
        devices = [_device(row) for row in cur.fetchall()]
    return {"available": vapid is not None, "public_key": vapid.public_key if vapid else None, "devices": devices}


def subscribe(user_id: str, endpoint: str, p256dh: str, auth: str, label: str | None) -> dict[str, Any]:
    """Add or refresh this device. An endpoint belongs to one account: another account
    takes it over only by presenting the same keys, which is the same browser signing in
    again, not someone who merely learnt the address."""
    if webpush.vapid_from_env() is None:
        raise Unavailable
    webpush.check_endpoint(endpoint)
    webpush.validate_keys(p256dh, auth)
    with db.connect() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """INSERT INTO push_subscription AS s (user_id, endpoint, p256dh, auth, label)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (endpoint) DO UPDATE SET
                   user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
                   label = EXCLUDED.label, updated_at = now(),
                   id = CASE WHEN s.user_id = EXCLUDED.user_id THEN s.id ELSE EXCLUDED.id END,
                   created_at = CASE WHEN s.user_id = EXCLUDED.user_id THEN s.created_at ELSE EXCLUDED.created_at END,
                   last_success_at = CASE WHEN s.user_id = EXCLUDED.user_id THEN s.last_success_at END
               WHERE s.user_id = EXCLUDED.user_id OR (s.p256dh = EXCLUDED.p256dh AND s.auth = EXCLUDED.auth)
               RETURNING id, endpoint, label, created_at, last_success_at""",
            [user_id, endpoint, p256dh, auth, label],
        )
        row = cur.fetchone()
        if row is None:
            raise SubscriptionTaken
        cur.execute(
            """DELETE FROM push_subscription WHERE user_id = %s AND id IN (
                   SELECT id FROM push_subscription WHERE user_id = %s AND id <> %s
                   ORDER BY updated_at DESC, id OFFSET %s)""",
            [user_id, user_id, row["id"], MAX_DEVICES - 1],
        )
    return _device(row)


def unsubscribe(user_id: str, device_id: UUID) -> bool:
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM push_subscription WHERE user_id = %s AND id = %s", [user_id, device_id])
        return cur.rowcount > 0


# ---- delivery --------------------------------------------------------------------------------


def deliver(user_id: str, notice: Notice, vapid: webpush.Vapid, device_id: UUID | None = None) -> Counter:
    """Send to every device (or one), dropping the subscriptions the service says are gone."""
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT id, endpoint, p256dh, auth FROM push_subscription "
            "WHERE user_id = %s AND (%s::uuid IS NULL OR id = %s) ORDER BY created_at, id",
            [user_id, device_id, device_id],
        ).fetchall()
    payload = json.dumps(
        {"title": notice.title, "body": notice.body, "url": notice.url, "tag": f"{notice.kind}:{notice.ref}"},
        ensure_ascii=False,
    ).encode("utf-8")
    outcomes: Counter = Counter()
    for row_id, endpoint, p256dh, auth in rows:
        try:
            outcome = webpush.send(endpoint, p256dh, auth, payload, vapid, ttl=notice.ttl)
        except Exception as exc:  # noqa: BLE001 - one broken device must not stop the others
            logger.warning("push delivery error: %s", type(exc).__name__)
            outcome = "unknown"
        outcomes[outcome] += 1
        if outcome in ("sent", "gone"):
            with db.connect() as conn:
                if outcome == "sent":
                    conn.execute(
                        "UPDATE push_subscription SET last_success_at = now() WHERE user_id = %s AND id = %s",
                        [user_id, row_id],
                    )
                else:
                    # Unless the browser re-registered it meanwhile with new keys.
                    conn.execute(
                        "DELETE FROM push_subscription WHERE user_id = %s AND id = %s AND p256dh = %s",
                        [user_id, row_id, p256dh],
                    )
    return outcomes


def _claim(user_id: str, kind: str, ref: str) -> bool:
    with db.connect() as conn:
        row = conn.execute(
            """INSERT INTO notification_log (user_id, kind, ref)
               SELECT %s, %s, %s WHERE EXISTS (SELECT 1 FROM push_subscription WHERE user_id = %s)
               ON CONFLICT (user_id, kind, ref) DO NOTHING RETURNING 1""",
            [user_id, kind, ref, user_id],
        ).fetchone()
    return row is not None


def _settle(user_id: str, notice: Notice, outcomes: Counter) -> None:
    with db.connect() as conn:
        if outcomes["retry"] and not outcomes["sent"] and not outcomes["unknown"]:
            # Certainly undelivered: give the claim back, a later run retries in the window.
            conn.execute(
                "DELETE FROM notification_log WHERE user_id = %s AND kind = %s AND ref = %s",
                [user_id, notice.kind, notice.ref],
            )
        else:
            conn.execute(
                "UPDATE notification_log SET status = %s WHERE user_id = %s AND kind = %s AND ref = %s",
                ["sent" if outcomes["sent"] else "failed", user_id, notice.kind, notice.ref],
            )


def send_test(user_id: str, device_id: UUID | None, now: float | None = None) -> dict[str, int]:
    vapid = webpush.vapid_from_env()
    if vapid is None:
        raise Unavailable
    stamp = now if now is not None else datetime.now(timezone.utc).timestamp()
    with db.connect() as conn:
        recent = conn.execute(
            "SELECT 1 FROM notification_log WHERE user_id = %s AND kind = 'test' "
            "AND created_at > now() - make_interval(secs => %s)",
            [user_id, TEST_COOLDOWN_S],
        ).fetchone()
    # The bucket makes two simultaneous requests collide on the primary key.
    ref = str(int(stamp // TEST_COOLDOWN_S))
    if recent or not _claim_test(user_id, ref):
        raise TooSoon
    notice = Notice("test", ref, "Notifiche attive", "Questa è una prova di Passo.", "/settings/notifiche", 300)
    outcomes = deliver(user_id, notice, vapid, device_id)
    with db.connect() as conn:
        conn.execute(
            "UPDATE notification_log SET status = %s WHERE user_id = %s AND kind = 'test' AND ref = %s",
            ["sent" if outcomes["sent"] else "failed", user_id, ref],
        )
    return {
        "sent": outcomes["sent"],
        "removed": outcomes["gone"],
        "failed": outcomes["failed"] + outcomes["retry"] + outcomes["unknown"],
    }


def _claim_test(user_id: str, ref: str) -> bool:
    with db.connect() as conn:
        row = conn.execute(
            "INSERT INTO notification_log (user_id, kind, ref) VALUES (%s, 'test', %s) "
            "ON CONFLICT (user_id, kind, ref) DO NOTHING RETURNING 1",
            [user_id, ref],
        ).fetchone()
    return row is not None


# ---- what is due -----------------------------------------------------------------------------


def _within(now: datetime, day: date_type, at: time, tz: ZoneInfo) -> bool:
    # Compared in UTC: two datetimes of the same zone subtract as wall clocks, ignoring DST.
    scheduled = datetime.combine(day, at, tzinfo=tz).astimezone(timezone.utc)
    return timedelta(0) <= now.astimezone(timezone.utc) - scheduled < WINDOW


def reminder_target(now: datetime, reminder_time: str, tz: ZoneInfo) -> date_type | None:
    """The day of the sessions to remind about, when a reminder is due at `now`."""
    try:
        at = time.fromisoformat(reminder_time)
    except ValueError:
        return None
    today = now.astimezone(tz).date()
    # Yesterday's too: a time just before midnight is still due just after it.
    for day in (today, today - timedelta(days=1)):
        if _within(now, day, at, tz):
            return day + timedelta(days=1) if at.hour >= 12 else day
    return None


def _has_session(conn, user_id: str, first: date_type, last: date_type) -> bool:
    return conn.execute(
        """SELECT 1 FROM plan_session ps
           JOIN user_training_plan p ON p.user_id = ps.user_id AND p.id = ps.plan_id
           WHERE ps.user_id = %s AND p.is_active AND ps.date BETWEEN %s AND %s LIMIT 1""",
        [user_id, first, last],
    ).fetchone() is not None


def due(user_id: str, preferences: dict[str, Any], now: datetime) -> list[Notice]:
    tz = timezone_rome()
    local = now.astimezone(tz)
    today = local.date()
    daytime = DAYTIME[0] <= local.time() < DAYTIME[1]
    notices: list[Notice] = []
    with db.connect() as conn:
        if preferences["reminder"]:
            target = reminder_target(now, preferences["reminder_time"], tz)
            if target is not None and target >= today and _has_session(conn, user_id, target, target):
                when = "Oggi" if target == today else "Domani"
                notices.append(Notice(
                    "reminder", target.isoformat(), f"{when} ti alleni",
                    f"C’è una seduta in programma per {when.lower()}. Tocca per vederla.",
                    f"/week/{target.isoformat()}", 3600,
                ))

        if preferences["checkin"] and daytime:
            arrived = conn.execute(
                """SELECT 1 FROM activity a
                   WHERE a.user_id = %s AND a.day = %s AND a.sport = ANY(%s)
                     AND a.source IN ('garmin', 'strava')
                     AND a.duplicate_of IS NULL AND a.fetched_at BETWEEN %s AND %s
                     AND a.start_time + make_interval(secs => GREATEST(a.duration_min, 0) * 60)
                         BETWEEN %s AND %s
                     AND NOT EXISTS (SELECT 1 FROM checkin c WHERE c.user_id = a.user_id AND c.date = a.day)
                   LIMIT 1""",
                [user_id, today, list(RUNNING_SPORTS), now - ARRIVAL_WINDOW, now, now - ARRIVAL_WINDOW, now],
            ).fetchone()
            if arrived:
                notices.append(Notice(
                    "checkin", today.isoformat(), "Com’è andata?",
                    "La corsa è arrivata. Il check-in dura dieci secondi.", "/today", 3600 * 2,
                ))

        if preferences["weekly_summary"] and today.weekday() == 6 and _within(now, today, WEEKLY_AT, tz):
            monday = today - timedelta(days=6)
            if _has_session(conn, user_id, monday, today):
                notices.append(Notice(
                    "weekly_summary", monday.isoformat(), "La tua settimana",
                    "Guarda com’è andata la settimana.", "/week", 3600 * 3,
                ))

        if preferences["plan_changes"] and daytime:
            change = conn.execute(
                """SELECT id FROM plan_adaptation
                   WHERE user_id = %s AND day = %s AND status IN ('pending', 'applied')
                     AND created_at BETWEEN %s AND %s
                   ORDER BY created_at DESC LIMIT 1""",
                [user_id, today, now - CHANGE_WINDOW, now],
            ).fetchone()
            if change:
                notices.append(Notice(
                    "plan_changes", str(change[0]), "Novità nel piano",
                    "C’è una modifica da vedere. Tocca per aprirla.", "/today", 3600 * 3,
                ))
    return notices


def run_due(now: datetime | None = None) -> dict[str, int]:
    """One cron pass. Safe to run at any frequency and concurrently with itself."""
    summary = {"users": 0, "sent": 0, "removed": 0, "failed": 0, "errors": 0}
    vapid = webpush.vapid_from_env()
    if vapid is None:
        return summary
    now = now or datetime.now(timezone.utc)
    with db.connect() as conn:
        conn.execute("DELETE FROM notification_log WHERE created_at < now() - %s::interval", [LOG_KEPT])
        users = conn.execute(
            """SELECT u.user_id, s.settings
               FROM (SELECT DISTINCT user_id FROM push_subscription) u
               LEFT JOIN user_settings s ON s.user_id = u.user_id
               ORDER BY u.user_id"""
        ).fetchall()
    for user_id, stored in users:
        summary["users"] += 1
        try:
            preferences = athlete.merge_settings(stored)["notifications"]
            for notice in due(user_id, preferences, now):
                if not _claim(user_id, notice.kind, notice.ref):
                    continue
                outcomes = deliver(user_id, notice, vapid)
                _settle(user_id, notice, outcomes)
                summary["sent"] += outcomes["sent"]
                summary["removed"] += outcomes["gone"]
                summary["failed"] += outcomes["failed"] + outcomes["retry"] + outcomes["unknown"]
        except Exception as exc:  # noqa: BLE001 - one account must not stop the others
            summary["errors"] += 1
            logger.warning("notifications failed for one account: %s", type(exc).__name__, exc_info=True)
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m training_plan.notifications", description="Invia le notifiche dovute.")
    parser.add_argument("--generate-keys", action="store_true", help="stampa una nuova coppia di chiavi VAPID ed esce")
    args = parser.parse_args(argv)
    if args.generate_keys:
        public, private = webpush.generate_keys()
        print(f"{webpush.ENV_PUBLIC}={public}\n{webpush.ENV_PRIVATE}={private}")
        return 0

    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    if webpush.vapid_from_env() is None:
        print("Notifiche non configurate: nessun invio.")
        return 0
    try:
        summary = run_due()
    finally:
        db.close_pool()
    print(" ".join(f"{key}={value}" for key, value in summary.items()))
    return 1 if summary["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
