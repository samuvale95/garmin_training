"""Notifications against a real, local-only PostgreSQL and a local fake push service."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from training_plan import account, athlete, checkin, db, history, notifications, plan_adaptation, webpush
from training_plan.api import app as fastapi_app

from .test_account_profile_db import pg  # noqa: F401 - fixture
from .test_webpush import browser_keys, decrypt, push_server, vapid  # noqa: F401 - fixtures

ROME = ZoneInfo("Europe/Rome")
# A Saturday, so that the next day is the weekly summary's.
SATURDAY = date(2026, 12, 26)


def at(day: date, hhmm: str) -> datetime:
    return datetime.combine(day, time.fromisoformat(hhmm), tzinfo=ROME).astimezone(timezone.utc)


@pytest.fixture
def store(pg, push_server, vapid, monkeypatch):
    monkeypatch.delenv("PASSO_TZ", raising=False)
    notifications.ensure_schema()
    notifications.ensure_schema()  # idempotent
    plan_adaptation.ensure_schema()
    account.ensure_schema()
    return pg


class Device:
    def __init__(self, server, name, user="u"):
        self.key, self.p256dh, self.auth = browser_keys()
        self.name, self.server, self.endpoint = name, server, server.endpoint(name)
        self.id = notifications.subscribe(user, self.endpoint, self.p256dh, self.auth, name)["id"]

    def received(self) -> list[dict]:
        return [
            json.loads(decrypt(body, self.key, self.p256dh, self.auth))
            for path, _, body in self.server.requests if path == f"/{self.name}"
        ]


def add_session(store, day: date, user="u", active=True, plan="p", title="Dolore al ginocchio: rientro"):
    with store() as conn:
        conn.execute(
            "INSERT INTO user_training_plan (user_id, id, is_active) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
            [user, plan, active],
        )
        conn.execute(
            "INSERT INTO plan_session (user_id, date, sport, title, steps, origin, plan_id) "
            "VALUES (%s, %s, 'running', %s, '[]', 'manual', %s)",
            [user, day, title, plan],
        )


def prefs(user="u", **values):
    athlete.update_settings(user, {"notifications": values})


def rows(store, sql, *args):
    with store() as conn:
        return conn.execute(sql, list(args)).fetchall()


def test_reminder_the_evening_before_at_the_chosen_time(store, push_server):
    phone = Device(push_server, "phone")
    prefs(reminder_time="19:00")
    add_session(store, SATURDAY + timedelta(days=1))
    assert notifications.run_due(at(SATURDAY, "18:59"))["sent"] == 0
    assert notifications.run_due(at(SATURDAY, "19:04"))["sent"] == 1
    assert notifications.run_due(at(SATURDAY, "19:09"))["sent"] == 0
    [message] = phone.received()
    assert message["title"] == "Domani ti alleni" and message["url"] == "/week/2026-12-27"
    assert "ginocchio" not in json.dumps(message)


def test_a_morning_time_reminds_of_todays_session(store, push_server):
    phone = Device(push_server, "phone")
    add_session(store, SATURDAY)  # default time 07:30
    assert notifications.run_due(at(SATURDAY, "07:35"))["sent"] == 1
    assert phone.received()[0]["title"] == "Oggi ti alleni"


def test_an_old_reminder_is_not_recovered(store, push_server):
    Device(push_server, "phone")
    prefs(reminder_time="19:00")
    add_session(store, SATURDAY + timedelta(days=1))
    assert notifications.run_due(at(SATURDAY, "19:30"))["sent"] == 0
    assert notifications.run_due(at(SATURDAY + timedelta(days=1), "08:00"))["sent"] == 0


def test_nothing_without_a_session_of_an_active_program_or_with_the_switch_off(store, push_server):
    Device(push_server, "phone")
    prefs(reminder_time="19:00")
    add_session(store, SATURDAY + timedelta(days=1), active=False)
    assert notifications.run_due(at(SATURDAY, "19:00"))["sent"] == 0
    add_session(store, SATURDAY + timedelta(days=1), plan="live")
    prefs(reminder=False)
    assert notifications.run_due(at(SATURDAY, "19:00"))["sent"] == 0


@pytest.mark.parametrize("day,chosen,now_day,now,expected", [
    # Summer and winter offsets, and a time just before midnight seen just after it.
    (date(2026, 7, 1), "19:00", date(2026, 7, 1), "19:00", date(2026, 7, 2)),
    (date(2026, 12, 1), "23:50", date(2026, 12, 2), "00:05", date(2026, 12, 2)),
    # Clocks go back at 03:00 -> 02:00; 02:30 happens twice and only the first is in time.
    (date(2026, 10, 25), "02:30", date(2026, 10, 25), "02:40", date(2026, 10, 25)),
])
def test_reminder_times_are_rome_wall_clock(day, chosen, now_day, now, expected):
    assert notifications.reminder_target(at(now_day, now), chosen, ROME) == expected


def test_reminder_does_not_follow_utc():
    assert notifications.reminder_target(datetime(2026, 7, 1, 19, 0, tzinfo=timezone.utc), "19:00", ROME) is None
    assert notifications.reminder_target(datetime(2026, 7, 1, 17, 0, tzinfo=timezone.utc), "19:00", ROME) == date(2026, 7, 2)


def test_concurrent_runs_send_once(store, push_server):
    phone = Device(push_server, "phone")
    prefs(reminder_time="19:00")
    add_session(store, SATURDAY + timedelta(days=1))
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: notifications.run_due(at(SATURDAY, "19:01")), range(8)))
    assert sum(r["sent"] for r in results) == 1 and sum(r["errors"] for r in results) == 0
    assert len(phone.received()) == 1


def test_every_device_gets_it_and_expired_ones_are_removed(store, push_server):
    phone, old, tablet = (Device(push_server, name) for name in ("phone", "old", "tablet"))
    push_server.status["/old"] = 410
    add_session(store, SATURDAY)
    summary = notifications.run_due(at(SATURDAY, "07:30"))
    assert (summary["sent"], summary["removed"]) == (2, 1)
    assert [d["label"] for d in notifications.config("u")["devices"]] == ["phone", "tablet"]


def test_a_refused_delivery_is_retried_only_inside_the_window(store, push_server):
    phone = Device(push_server, "phone")
    add_session(store, SATURDAY)
    push_server.status["/phone"] = 503
    assert notifications.run_due(at(SATURDAY, "07:30"))["failed"] == 1
    assert rows(store, "SELECT * FROM notification_log") == []
    del push_server.status["/phone"]
    assert notifications.run_due(at(SATURDAY, "07:35"))["sent"] == 1
    assert notifications.run_due(at(SATURDAY, "07:40"))["sent"] == 0


def test_an_ambiguous_delivery_is_not_repeated(store, push_server, monkeypatch):
    Device(push_server, "phone")
    add_session(store, SATURDAY)
    calls = []
    monkeypatch.setattr(webpush, "send", lambda *a, **k: calls.append(1) or "unknown")
    notifications.run_due(at(SATURDAY, "07:30"))
    notifications.run_due(at(SATURDAY, "07:35"))
    assert len(calls) == 1


def test_checkin_when_todays_run_has_arrived(store, push_server):
    phone = Device(push_server, "phone")
    now = datetime.now(timezone.utc).astimezone(ROME)
    today = now.date()
    midday = now.replace(hour=12).astimezone(timezone.utc)
    prefs(reminder=False, weekly_summary=False)
    history.save_activity("u", "manual", 1, today, {"sport": "running"})
    history.save_activity("u", "strava", 2, today, {"sport": "Ride"})
    history.save_activity("u", "strava", 3, today - timedelta(days=1), {"sport": "Run"})
    with store() as conn:
        conn.execute("UPDATE activity SET fetched_at = %s", [midday - timedelta(minutes=5)])
    assert notifications.run_due(midday)["sent"] == 0
    history.save_activity("u", "garmin", 4, today, {
        "sport": "running", "start_time": midday - timedelta(minutes=45), "duration_min": 30,
    })
    with store() as conn:
        conn.execute("UPDATE activity SET fetched_at = %s", [midday - timedelta(minutes=5)])
    assert notifications.run_due(midday.astimezone(ROME).replace(hour=23).astimezone(timezone.utc))["sent"] == 0  # night
    assert notifications.run_due(midday + timedelta(hours=3))["sent"] == 0  # arrived too long ago
    assert notifications.run_due(midday)["sent"] == 1
    assert notifications.run_due(midday)["sent"] == 0
    assert phone.received()[0]["url"] == "/today"


def test_no_checkin_prompt_once_answered(store, push_server):
    Device(push_server, "phone")
    midday = at(SATURDAY, "12:00")
    checkin.save("u", checkin.CheckIn(date=SATURDAY, body="bene"), today=SATURDAY)
    history.save_activity("u", "garmin", 4, SATURDAY, {
        "sport": "running", "start_time": midday - timedelta(minutes=30),
    })
    with store() as conn:
        conn.execute("UPDATE activity SET fetched_at = %s", [midday - timedelta(minutes=5)])
    assert notifications.run_due(midday)["sent"] == 0


def test_no_checkin_for_an_old_or_undated_run_reimported_today(store, push_server):
    Device(push_server, "phone")
    now = at(SATURDAY, "19:00")
    prefs(reminder=False, weekly_summary=False)
    history.save_activity("u", "garmin", 1, SATURDAY, {
        "sport": "running", "start_time": now - timedelta(hours=5), "duration_min": 40,
    })
    history.save_activity("u", "strava", 2, SATURDAY, {"sport": "Run"})
    with store() as conn:
        conn.execute("UPDATE activity SET fetched_at = %s", [now - timedelta(minutes=1)])
    assert notifications.run_due(now)["sent"] == 0


def test_weekly_summary_on_sunday_evening(store, push_server):
    phone = Device(push_server, "phone")
    prefs(reminder=False)
    sunday = SATURDAY + timedelta(days=1)
    add_session(store, SATURDAY)
    assert notifications.run_due(at(SATURDAY, "19:00"))["sent"] == 0
    assert notifications.run_due(at(sunday, "19:00"))["sent"] == 1
    assert notifications.run_due(at(sunday, "19:05"))["sent"] == 0
    assert phone.received()[0]["url"] == "/week"


def test_plan_change_is_announced_once(store, push_server):
    phone = Device(push_server, "phone")
    midday = at(SATURDAY, "12:00")
    for status, age in (("rejected", 1), ("pending", 8 * 60), ("pending", 10)):
        with store() as conn:
            conn.execute(
                "INSERT INTO plan_adaptation (id, user_id, created_at, day, status, events, changes, conflicts, ops, undo) "
                "VALUES (gen_random_uuid(), 'u', %s, %s, %s, '[]', '[]', '[]', '{}', '{}')",
                [midday - timedelta(minutes=age), SATURDAY, status],
            )
        expected = int(status == "pending" and age == 10)
        assert notifications.run_due(midday)["sent"] == expected
    assert notifications.run_due(midday)["sent"] == 0
    assert len(phone.received()) == 1


def test_one_endpoint_one_account(store, push_server):
    phone = Device(push_server, "phone")
    _, other_p256dh, other_auth = browser_keys()
    with pytest.raises(notifications.SubscriptionTaken):
        notifications.subscribe("intruder", phone.endpoint, other_p256dh, other_auth, None)
    with store() as conn:
        conn.execute(
            "UPDATE push_subscription SET created_at='2025-01-01', last_success_at='2025-01-02' WHERE endpoint=%s",
            [phone.endpoint],
        )
    refreshed = notifications.subscribe("u", phone.endpoint, phone.p256dh, phone.auth, "phone")
    assert refreshed["id"] == phone.id and refreshed["last_success_at"] is not None
    moved = notifications.subscribe("v", phone.endpoint, phone.p256dh, phone.auth, "phone")
    assert moved["id"] != phone.id
    assert moved["created_at"] > refreshed["created_at"]
    assert moved["last_success_at"] is None
    assert notifications.config("u")["devices"] == []
    assert len(notifications.config("v")["devices"]) == 1
    assert notifications.unsubscribe("u", moved["id"]) is False


def test_devices_are_capped(store, push_server):
    for i in range(notifications.MAX_DEVICES + 3):
        Device(push_server, f"d{i}")
    labels = [d["label"] for d in notifications.config("u")["devices"]]
    assert len(labels) == notifications.MAX_DEVICES and "d0" not in labels and labels[-1] == "d12"


@pytest.fixture
def client(store, monkeypatch):
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    return TestClient(fastapi_app)


def test_api_subscribe_test_and_remove(client, push_server):
    key, p256dh, auth = browser_keys()
    endpoint = push_server.endpoint("phone")
    config = client.get("/notifications/push").json()
    assert config["available"] is True and config["public_key"] and config["devices"] == []

    body = {"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}, "label": "iPhone"}
    device = client.post("/notifications/push/subscriptions", json=body).json()
    assert device["endpoint_hash"] == notifications.endpoint_hash(endpoint)
    assert client.post("/notifications/push/subscriptions", json=body).json()["id"] == device["id"]
    listed = client.get("/notifications/push")
    assert len(listed.json()["devices"]) == 1 and endpoint not in listed.text and auth not in listed.text

    assert client.post("/notifications/push/test", json={"device_id": device["id"]}).json() == {"sent": 1, "failed": 0, "removed": 0}
    assert client.post("/notifications/push/test", json={}).status_code == 429
    assert decrypt(push_server.requests[0][2], key, p256dh, auth)

    assert client.delete(f"/notifications/push/subscriptions/{device['id']}").json() == {"removed": True}
    assert client.delete(f"/notifications/push/subscriptions/{device['id']}").json() == {"removed": False}


def test_api_refuses_private_endpoints(client):
    _, p256dh, auth = browser_keys()
    for endpoint in ("https://127.0.0.1/x", "http://push.example.test/x", "https://internal.example.test/x"):
        response = client.post(
            "/notifications/push/subscriptions", json={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}}
        )
        assert response.status_code == 422, endpoint


def test_without_keys_nothing_is_offered(client, monkeypatch, push_server):
    monkeypatch.delenv(webpush.ENV_PRIVATE)
    assert client.get("/notifications/push").json() == {"available": False, "public_key": None, "devices": []}
    _, p256dh, auth = browser_keys()
    body = {"endpoint": push_server.endpoint("a"), "keys": {"p256dh": p256dh, "auth": auth}}
    assert client.post("/notifications/push/subscriptions", json=body).status_code == 503
    assert client.post("/notifications/push/test", json={}).status_code == 503
    assert notifications.run_due()["users"] == 0
    assert notifications.main([]) == 0


def test_export_and_account_deletion(store, push_server):
    phone = Device(push_server, "phone")
    Device(push_server, "other", user="v")
    notifications.send_test("u", None)
    data = account.export_snapshot("u", None)["data"]
    assert set(data["push_subscription"][0]) == {"id", "label", "created_at", "last_success_at"}
    assert data["notification_log"][0]["kind"] == "test"
    text = str(data)
    assert phone.endpoint not in text and phone.p256dh not in text and phone.auth not in text

    account.delete_rows("u", email=None, was_admin=False)
    assert rows(store, "SELECT user_id FROM push_subscription") == [("v",)]
    assert rows(store, "SELECT * FROM notification_log") == []


def test_client_roles_have_no_access(store):
    flags = rows(
        store,
        "SELECT relrowsecurity FROM pg_class WHERE oid IN (to_regclass('push_subscription'), to_regclass('notification_log'))",
    )
    assert flags == [(True,), (True,)]
    roles = [r[0] for r in rows(store, "SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')")]
    for role in roles:
        assert rows(store, "SELECT has_table_privilege(%s, 'push_subscription', 'SELECT')", role) == [(False,)]


def test_the_cron_command_runs_a_pass_and_reports_it(store, push_server, capsys, monkeypatch):
    phone = Device(push_server, "phone")
    real = notifications.run_due
    monkeypatch.setattr(notifications, "run_due", lambda: real(at(SATURDAY, "07:30")))
    add_session(store, SATURDAY)
    assert notifications.main([]) == 0
    assert capsys.readouterr().out.strip() == "users=1 sent=1 removed=0 failed=0 errors=0"
    assert len(phone.received()) == 1
