"""The v2 profile SQL against a real, local-only PostgreSQL.

Like `test_programs.py`: requires PASSO_TEST_DATABASE_URL pointing at localhost or a Unix
socket, works inside its own random schema and drops it afterwards; DATABASE_URL is never
used. Skipped without it.
"""

from __future__ import annotations

import hashlib
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict
from psycopg.types.json import Jsonb

from training_plan import account, admins, athlete, checkin, credits, db, history, plan_store, programs
from training_plan.api import user_tokenstore


@pytest.fixture
def pg(monkeypatch):
    url = os.getenv("PASSO_TEST_DATABASE_URL")
    if not url:
        pytest.skip("PASSO_TEST_DATABASE_URL non configurato: richiede PostgreSQL locale isolato")
    if conninfo_to_dict(url).get("host") not in ("localhost", "127.0.0.1", "::1", "/tmp", "/private/tmp"):
        pytest.fail("I test di integrazione rifiutano database remoti")
    schema = "passo_test_" + uuid4().hex
    with psycopg.connect(url) as conn:
        conn.execute(f'CREATE SCHEMA "{schema}"')

    def connect():
        return psycopg.connect(url, options=f"-c search_path={schema}")

    monkeypatch.setattr(db, "connect", connect)
    try:
        for module in (db, history, plan_store, programs, checkin, admins, user_tokenstore, athlete, credits, account):
            module.ensure_schema()
        yield connect
    finally:
        with psycopg.connect(url) as conn:
            conn.execute(f'DROP SCHEMA "{schema}" CASCADE')


def test_athlete_data_roundtrip(pg):
    assert athlete.get_data("u") is None
    saved = athlete.save_data("u", {"runs_per_week": 4, "injuries": ["piede", "ginocchio"], "sex": "donna"})
    assert saved["injuries"] == ["ginocchio", "piede"] and saved["updated_at"] is not None
    again = athlete.save_data("u", {"runs_per_week": 2})
    assert again["sex"] is None and again["injuries"] == []
    assert athlete.get_data("u")["runs_per_week"] == 2


def test_settings_roundtrip(pg):
    assert athlete.get_settings("u") == athlete.DEFAULTS
    athlete.update_settings("u", {"notifications": {"checkin": False}})
    out = athlete.update_settings("u", {"theme": "notte"})
    assert out["notifications"]["checkin"] is False and out["theme"] == "notte"
    assert athlete.get_settings("u") == out


@pytest.mark.parametrize("pace", [[360, 330, 300, 270], [540 / 1.609344, 330, 300, 270]])
def test_settings_merges_concurrent_patches_and_survives_schema_restart(pg, pace):
    with pg() as conn:
        conn.execute("INSERT INTO user_settings (user_id, settings) VALUES (%s, %s)", [
            "u", Jsonb({"units": "mi", "notifications": {"checkin": False}}),
        ])
    athlete.ensure_schema()
    athlete.ensure_schema()
    hr = [120, 140, 155, 175]
    with ThreadPoolExecutor(max_workers=2) as pool:
        patches = [{"display_name": "Ada", "zone_overrides": {"hr_upper_bpm": hr}},
                   {"zone_overrides": {"pace_upper_sec_per_km": pace}}]
        list(pool.map(lambda patch: athlete.update_settings("u", patch), patches))
    out = athlete.get_settings("u")
    assert out["display_name"] == "Ada" and out["units"] == "mi" and out["notifications"]["checkin"] is False
    assert out["zone_overrides"] == {"hr_upper_bpm": hr, "pace_upper_sec_per_km": pace}
    out = athlete.update_settings("u", {"display_name": None, "zone_overrides": {"hr_upper_bpm": None}})
    assert out["display_name"] is None
    assert out["zone_overrides"] == {"hr_upper_bpm": None, "pace_upper_sec_per_km": pace}
    assert athlete.get_settings("v") == athlete.DEFAULTS


def test_strava_state_is_scoped_expiring_hashed_and_single_use(pg):
    user_tokenstore.save_strava_state("u", "valid-state")
    user_tokenstore.save_strava_state("v", "valid-state")
    user_tokenstore.save_strava_state("u", "expired-state")
    with pg() as conn:
        rows = conn.execute("SELECT state_hash, expires_at - created_at FROM strava_oauth_state WHERE user_id = %s", ["u"])
        assert all(len(digest) == 32 and ttl == timedelta(minutes=10) for digest, ttl in rows)
        conn.execute(
            """UPDATE strava_oauth_state SET expires_at = now() - interval '1 second'
               WHERE user_id = %s AND state_hash = %s""",
            ["u", hashlib.sha256(b"expired-state").digest()],
        )
    assert not user_tokenstore.consume_strava_state("wrong-user", "valid-state")
    assert not user_tokenstore.consume_strava_state("u", "expired-state")
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(user_tokenstore.consume_strava_state, "u", "valid-state") for _ in range(2)]
        assert sorted(future.result() for future in futures) == [False, True]
    user_tokenstore.clear_strava_states("u")
    assert user_tokenstore.consume_strava_state("v", "valid-state")


def test_export_reads_a_coherent_snapshot_with_projects_history_and_token_metadata(pg, monkeypatch):
    with pg() as conn:
        conn.execute("""CREATE TABLE mcp_token (
            user_id TEXT NOT NULL, id UUID NOT NULL, label TEXT, scopes TEXT[], token_hash BYTEA,
            created_at TIMESTAMPTZ DEFAULT now(), expires_at TIMESTAMPTZ, last_used_at TIMESTAMPTZ,
            revoked_at TIMESTAMPTZ, PRIMARY KEY (user_id, id))""")
        for user in ("u", "v"):
            conn.execute("INSERT INTO user_training_plan (user_id, id, name) VALUES (%s, 'same', %s)", [user, user])
            conn.execute("INSERT INTO program_draft (user_id, id, data) VALUES (%s, 'same', %s)", [
                user, Jsonb({"name": user, "original_yaml": "sport: running", "validation": {"token": "private-review"},
                             "job_token": "private-job", "sessions": [{"title": "Corsa"}]}),
            ])
            conn.execute(
                """INSERT INTO plan_session (user_id, id, date, title, sport, steps, origin, plan_id)
                   VALUES (%s, %s, CURRENT_DATE, %s, 'running', '[]', 'manual', 'same')""",
                [user, "d13826b4-4743-4212-91fe-68d9fdf3c4f6", user],
            )
        conn.execute("INSERT INTO strava_credentials (user_id, blob, needs_reconnect) VALUES ('u', %s, TRUE)", [b"private-provider"])
        conn.execute(
            "INSERT INTO mcp_token (user_id, id, label, scopes, token_hash) VALUES ('u', %s, 'Client', %s, %s)",
            [uuid4(), ["read"], b"private-token-hash"],
        )
        conn.execute("INSERT INTO food_entry (user_id, date, logged_at, source, thumbnail) VALUES ('u', '2026-12-26', "
                     "'2026-12-26T12:00:00Z', 'manual', %s)", [b"demo"])
    history.save_activity("u", "garmin", 5, date.today(), {"sport": "running", "title": "before"})
    history.save_activity("v", "garmin", 5, date.today(), {"sport": "running", "title": "other user"})

    original = account._export_value
    changed = False

    def update_during_read(value):
        nonlocal changed
        if not changed:
            changed = True
            with pg() as conn:
                conn.execute("UPDATE activity SET title = 'after' WHERE user_id = 'u'")
        return original(value)

    monkeypatch.setattr(account, "_export_value", update_during_read)
    snapshot = account.export_snapshot("u", "u@example.com")
    assert snapshot["profile"] == {"user_id": "u", "email": "u@example.com"}
    assert snapshot["exported_at"].utcoffset() == timedelta(0)
    exported = snapshot["data"]
    assert [row["name"] for row in exported["user_training_plan"]] == ["u"]
    assert [row["title"] for row in exported["plan_session"]] == ["u"]
    assert [row["title"] for row in exported["activity"]] == ["before"]
    assert [row["data"]["name"] for row in exported["program_draft"]] == ["u"]
    assert exported["program_draft"][0]["data"]["sessions"] == [{"title": "Corsa"}]
    assert exported["food_entry"][0]["thumbnail"] == "ZGVtbw=="
    assert set(exported["mcp_token"][0]) == {"id", "label", "scopes", "created_at", "expires_at", "last_used_at", "revoked_at"}
    # The connection flag is exported from metadata while the unreadable blob stays private.
    assert exported["connections"] == {"garmin": {"connected": False}, "strava": {"connected": False}}
    assert "private-" not in str(snapshot)


def test_records_and_stats_from_stored_activities(pg):
    today = date.today()
    history.save_activity("u", "garmin", 1, today, {"sport": "running", "distance_km": 5.1, "duration_min": 25})
    history.save_activity("u", "garmin", 2, today, {"sport": "cycling", "distance_km": 5.0, "duration_min": 10})
    history.save_activity("u", "garmin", 3, today - timedelta(days=7), {"sport": "running", "distance_km": 8.0, "duration_min": 45})
    history.save_activity("v", "garmin", 4, today, {"sport": "running", "distance_km": 5.0, "duration_min": 15})
    records = athlete.personal_records("u")
    assert records["5k"].activity_id == 1 and records["10k"] is None
    stats = athlete.profile_stats("u", today)
    assert stats.streak_weeks == 2
    assert stats.runs == sum(1 for d in (today, today - timedelta(days=7)) if d.year == today.year)


def test_credits_reserve_and_settle(pg):
    now = datetime.now(timezone.utc)
    credits.settle(credits.reserve("u", "plan", now=now), True, now=now)
    with pytest.raises(credits.QuotaExhausted):
        credits.reserve("u", "plan", now=now)
    reservation = credits.reserve("u", "edits", now=now)
    credits.settle(reservation, False)
    assert credits.used("u", "edits", now) == 0 and credits.used("u", "plan", now) == 1


def test_account_deletion_removes_only_the_callers_rows(pg, monkeypatch):
    monkeypatch.setenv("PASSO_ADMIN_USER_IDS", "")
    for user in ("u", "v"):
        athlete.save_data(user, {"runs_per_week": 3})
        athlete.update_settings(user, {"theme": "notte"})
        history.save_activity(user, "garmin", {"u": 10, "v": 11}[user], date.today(), {"sport": "running"})
        with pg() as conn:
            conn.execute("INSERT INTO garmin_credentials (user_id, blob) VALUES (%s, %s)", [user, b"x"])
            conn.execute("INSERT INTO strava_credentials (user_id, blob) VALUES (%s, %s)", [user, b"x"])
        user_tokenstore.save_strava_state(user, "pending-state")
    credits.reserve("u", "edits")

    result = account.delete_account("u", None, "ELIMINA")
    assert {"athlete_data", "user_settings", "activity", "garmin_credentials", "strava_credentials",
            "strava_oauth_state"} <= set(result["tables"])
    assert "ai_credit_use" not in result["tables"]
    assert not user_tokenstore.consume_strava_state("u", "pending-state")
    assert user_tokenstore.consume_strava_state("v", "pending-state")
    assert athlete.get_data("u") is None and athlete.get_data("v") is not None
    with pg() as conn:
        assert conn.execute("SELECT count(*) FROM garmin_credentials WHERE user_id = 'u'").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM strava_credentials WHERE user_id = 'v'").fetchone()[0] == 1
        assert conn.execute("SELECT deleted_user_id FROM account_deletion_audit").fetchall() == [("u",)]


def _athlete_api(monkeypatch):
    from importlib import import_module

    from fastapi.testclient import TestClient

    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "alice")
    return TestClient(import_module("training_plan.api.app").app)


@pytest.mark.parametrize("answered", [True, False], ids=["existing profile", "no profile yet"])
def test_a_write_made_on_an_old_read_of_the_athlete_is_refused(pg, monkeypatch, answered):  # noqa: F811
    api = _athlete_api(monkeypatch)
    if answered:
        api.put("/profile/athlete", json={"runs_per_week": 3})
    read = api.get("/profile/athlete").json()["athlete"]
    version = read["updated_at"] if read else None
    # Someone else saves between that read and our write.
    other = {"runs_per_week": 5, "weight_kg": 70, "expected_updated_at": version}
    assert api.put("/profile/athlete", json=other).status_code == 200
    stale = api.put("/profile/athlete", json={"runs_per_week": 3, "expected_updated_at": version})
    assert stale.status_code == 409 and stale.json()["code"] == "profile_changed", stale.text
    stored = api.get("/profile/athlete").json()["athlete"]
    assert (stored["runs_per_week"], stored["weight_kg"]) == (5, 70)
    fresh = api.put("/profile/athlete", json={"runs_per_week": 4, "weight_kg": 70, "expected_updated_at": stored["updated_at"]})
    assert fresh.status_code == 200 and fresh.json()["athlete"]["runs_per_week"] == 4


def test_a_client_that_sends_no_version_can_create_but_never_overwrite(pg, monkeypatch):  # noqa: F811
    api = _athlete_api(monkeypatch)
    first = {"runs_per_week": 3, "weight_kg": 70.3, "injuries": ["piede", "ginocchio"],
             "recent_distance_km": 5, "recent_seconds": 1500, "recent_date": "2026-12-01"}
    assert api.put("/profile/athlete", json=first).status_code == 200
    assert api.put("/profile/athlete", json=first).status_code == 200  # the same answers again
    for older in ({"runs_per_week": 2}, {**first, "weight_kg": 71}):
        refused = api.put("/profile/athlete", json=older)
        assert refused.status_code == 409 and refused.json()["code"] == "profile_changed", refused.text
        assert "Aggiorna la pagina" in refused.json()["message"]
    stored = api.get("/profile/athlete").json()["athlete"]
    assert (stored["runs_per_week"], stored["weight_kg"]) == (3, 70.3)


@pytest.mark.parametrize("answered", [True, False], ids=["existing profile", "no profile yet"])
def test_two_simultaneous_writes_on_the_same_read_save_only_one(pg, answered):
    version = athlete.save_data("alice", {"runs_per_week": 2})["updated_at"] if answered else None

    def write(runs):
        try:
            athlete.save_data("alice", {"runs_per_week": runs}, expected_updated_at=version)
            return runs
        except athlete.ProfileChanged:
            return None

    for _ in range(5):
        with ThreadPoolExecutor(max_workers=2) as pool:
            saved = [runs for runs in pool.map(write, (3, 4)) if runs]
        assert len(saved) == 1 and athlete.get_data("alice")["runs_per_week"] == saved[0]
        if answered:
            version = athlete.get_data("alice")["updated_at"]
        else:
            with db.connect() as conn:
                conn.execute("DELETE FROM athlete_data WHERE user_id = 'alice'")
