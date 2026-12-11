"""The v2 profile SQL against a real, local-only PostgreSQL.

Like `test_programs.py`: requires PASSO_TEST_DATABASE_URL pointing at localhost or a Unix
socket, works inside its own random schema and drops it afterwards; DATABASE_URL is never
used. Skipped without it.
"""

from __future__ import annotations

import os
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict

from training_plan import account, admins, athlete, checkin, credits, db, history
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
    for module in (db, history, checkin, admins, user_tokenstore, athlete, credits, account):
        module.ensure_schema()
    yield connect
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
    credits.reserve("u", "edits")

    result = account.delete_account("u", None, "ELIMINA")
    assert {"athlete_data", "user_settings", "activity", "garmin_credentials", "strava_credentials", "ai_credit_use"} <= set(result["tables"])
    assert athlete.get_data("u") is None and athlete.get_data("v") is not None
    with pg() as conn:
        assert conn.execute("SELECT count(*) FROM garmin_credentials WHERE user_id = 'u'").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM strava_credentials WHERE user_id = 'v'").fetchone()[0] == 1
        assert conn.execute("SELECT deleted_user_id FROM account_deletion_audit").fetchall() == [("u",)]
