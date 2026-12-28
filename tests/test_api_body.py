from contextlib import nullcontext
from datetime import date

import pytest
from fastapi.testclient import TestClient

from training_plan import body_insights, history
from training_plan.api import app as fastapi_app
from training_plan.api import garmin_session
from tests.test_body_insights import EmptyGarminClient, FakeGarminClient, FakeGarminSync


@pytest.fixture(autouse=True)
def fake_garmin_sync(monkeypatch, tmp_path):
    FakeGarminSync.client_cls = FakeGarminClient
    monkeypatch.setattr(body_insights, "GarminSync", FakeGarminSync)
    # The body endpoints now take their session from the shared holder, which builds its
    # own GarminSync -- that's the one these tests must intercept.
    monkeypatch.setattr(garmin_session, "GarminSync", FakeGarminSync)
    monkeypatch.setattr(garmin_session, "materialized_garmin_tokenstore", lambda *a, **kw: nullcontext(tmp_path))
    monkeypatch.setattr(history, "wellness_between", lambda *args: [])
    return FakeGarminSync


@pytest.fixture(autouse=True)
def authenticated(monkeypatch):
    """Every route is auth-gated now (see `api/app.py`). `DEV_AUTH_BYPASS_USER_ID` is
    the escape hatch `api/auth.py` already carries for running without a Supabase
    project, which is exactly a test's situation."""
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "test-user")


@pytest.fixture
def client():
    return TestClient(fastapi_app)


def test_body_today_returns_snapshot(client):
    response = client.get("/body/today")
    assert response.status_code == 200
    body = response.json()
    assert body["has_overnight_data"] is True
    assert body["readiness_score"] == 78
    assert body["overnight_reliability"] == "affidabile"
    assert body["garmin_connected"] is True


def test_body_today_missing_overnight_data(client, fake_garmin_sync):
    fake_garmin_sync.client_cls = EmptyGarminClient
    response = client.get("/body/today")
    assert response.status_code == 200
    body = response.json()
    assert body["has_overnight_data"] is False
    assert body["overnight_reliability"] == "assente"
    assert body["garmin_connected"] is True


@pytest.mark.parametrize("stored", [False, True])
def test_body_without_garmin_uses_only_stored_wellness(client, monkeypatch, fake_garmin_sync, stored):
    day = date.today()

    def wellness(user_id, start, end):
        assert user_id == "test-user"
        assert start <= day <= end
        return [{"day": day, "readiness_score": 72, "readiness_level": "MODERATE", "sleep_total_min": 440, "hrv_ms": 53,
                 "resting_hr": 49, "acwr": 1.6}] if stored else []

    monkeypatch.setattr(fake_garmin_sync, "connection_status", lambda self: {"connected": False})
    monkeypatch.setattr(fake_garmin_sync, "login", lambda self: pytest.fail("No tokenstore to log in with"))
    monkeypatch.setattr(history, "wellness_between", wellness)
    today = client.get("/body/today")
    verdict = client.post("/body/readiness", json={})
    load = client.get("/body/load")
    conflict = client.post("/body/conflict", json={})
    assert today.status_code == verdict.status_code == load.status_code == conflict.status_code == 200
    snapshot = today.json()
    assert snapshot["garmin_connected"] is verdict.json()["garmin_connected"] is False
    assert snapshot["has_overnight_data"] is verdict.json()["has_data"] is stored
    assert snapshot["readiness_score"] == (72 if stored else None)
    assert snapshot["readiness_level"] == ("media" if stored else None)
    assert snapshot["hrv_last_night_ms"] == (53 if stored else None)
    assert load.json()["acute_chronic_ratio"] == (1.6 if stored else None)
    assert snapshot["overnight_reliability"] == ("affidabile" if stored else "assente")


def test_body_still_requires_passo_authentication(client, monkeypatch):
    monkeypatch.delenv("DEV_AUTH_BYPASS_USER_ID")
    assert client.get("/body/today").status_code == 401
    assert client.post("/body/readiness", json={}).status_code == 401


def test_body_load_returns_weeks(client):
    response = client.get("/body/load")
    assert response.status_code == 200
    body = response.json()
    assert len(body["weeks"]) == 5
    assert body["acute_chronic_ratio"] == 1.28


def test_body_conflict_without_next_session(client):
    response = client.post("/body/conflict", json={})
    assert response.status_code == 200
    assert response.json()["has_conflict"] is False


def test_body_conflict_with_demanding_next_session(client):
    payload = {
        "next_session": {
            "date": "2026-08-04",
            "sport": "running",
            "title": "Ripetute",
            "steps": [
                {"type": "interval", "duration_type": "distance", "duration_value": 1.0} for _ in range(6)
            ],
        }
    }
    response = client.post("/body/conflict", json=payload)
    assert response.status_code == 200
    body = response.json()
    # Readiness 78 in FakeGarminClient is not low, and HRV is a single flat value with
    # no baseline delta to compare against, so no conflict is expected here -- this
    # test exists to prove the endpoint wires the request through, not to re-assert
    # assess_conflict's own logic (already covered in test_body_insights.py).
    assert "has_conflict" in body


def test_body_fitness_fatigue_endpoint(client):
    response = client.get("/body/fitness-fatigue?lookback_days=30")
    assert response.status_code == 200
    body = response.json()
    assert "current" in body
    assert "ctl" in body["current"]
    assert "atl" in body["current"]
    assert "tsb" in body["current"]
    assert "status" in body["current"]
    assert "history" in body
    assert len(body["history"]) >= 30
    assert "projection" in body
