from contextlib import contextmanager
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest
from fastapi.testclient import TestClient

from training_plan.api import app as fastapi_app
from training_plan.api import routes_strava
from training_plan import strava_sync
from training_plan.strava_sync import StravaAuthError, StravaRateLimitError


class FakeStravaSync:
    instances: list["FakeStravaSync"] = []
    status_response = {"connected": True}
    activity_match_response = {"matched": False}
    shoes_response: list = []
    athlete_response = {"name": "Samuele Valente", "image_url": "https://cdn.strava.com/a.jpg"}
    connect_should_fail = False
    shoes_should_fail = False

    def __init__(self, *args, **kwargs):
        FakeStravaSync.instances.append(self)

    def authorize_url(self, *, state: str) -> str:
        return "https://www.strava.com/oauth/authorize?" + urlencode({"client_id": "fake", "state": state})

    def exchange_code(self, code: str) -> None:
        self.exchanges.append(code)
        if FakeStravaSync.connect_should_fail:
            raise StravaAuthError("sensitive provider response")

    def connection_status(self) -> dict:
        return FakeStravaSync.status_response

    def disconnect(self) -> None:
        pass

    def find_activity_match(self, session) -> dict:
        return FakeStravaSync.activity_match_response

    def find_activity_matches_for_range(self, sessions) -> dict:
        return {s.date.isoformat(): FakeStravaSync.activity_match_response for s in sessions}

    def athlete_profile(self) -> dict:
        return FakeStravaSync.athlete_response

    def shoe_wear(self) -> list:
        if FakeStravaSync.shoes_should_fail:
            raise StravaAuthError("Strava is not connected.")
        return FakeStravaSync.shoes_response

    def retire_shoe(self, gear_id: str) -> None:
        pass


@pytest.fixture(autouse=True)
def fake_strava(monkeypatch):
    FakeStravaSync.instances = []
    FakeStravaSync.status_response = {"connected": True}
    FakeStravaSync.activity_match_response = {"matched": False}
    FakeStravaSync.shoes_response = []
    FakeStravaSync.athlete_response = {"name": "Samuele Valente", "image_url": "https://cdn.strava.com/a.jpg"}
    FakeStravaSync.connect_should_fail = False
    FakeStravaSync.exchanges = []
    FakeStravaSync.shoes_should_fail = False
    monkeypatch.setattr(routes_strava, "StravaSync", FakeStravaSync)

    @contextmanager
    def paths(user_id):
        yield "tokens.json", "shoes.json"

    monkeypatch.setattr(routes_strava, "materialized_strava_paths", paths)
    states = set()

    def consume(user_id, state):
        try:
            states.remove((user_id, state))
        except KeyError:
            return False
        return True

    def clear(user_id):
        states.difference_update({entry for entry in states if entry[0] == user_id})

    monkeypatch.setattr(routes_strava, "save_strava_state", lambda u, s: states.add((u, s)))
    monkeypatch.setattr(routes_strava, "consume_strava_state", consume)
    monkeypatch.setattr(routes_strava, "clear_strava_states", clear)
    return FakeStravaSync


@pytest.fixture(autouse=True)
def authenticated(monkeypatch):
    """Every route is auth-gated now (see `api/app.py`). `DEV_AUTH_BYPASS_USER_ID` is
    the escape hatch `api/auth.py` already carries for running without a Supabase
    project, which is exactly a test's situation."""
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "test-user")


@pytest.fixture
def client():
    return TestClient(fastapi_app)


def _session_payload(day=10, title="Ripetute 6x1000", sport="running"):
    return {"date": f"2026-08-{day:02d}", "sport": sport, "title": title, "steps": []}


def test_authorize_returns_url(client):
    response = client.get("/strava/authorize")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json()["authorize_url"].startswith("https://www.strava.com/oauth/authorize")
    assert _state(response) != _state(client.get("/strava/authorize"))


def _state(response):
    return parse_qs(urlsplit(response.json()["authorize_url"]).query)["state"][0]


def test_authorize_rejects_batch(client):
    response = client.post("/batch", json={"paths": ["/strava/authorize"]})
    assert '"status": 422' in response.text
    assert "authorize_url" not in response.text


def test_connect_success(client):
    payload = {"code": "auth-code", "state": _state(client.get("/strava/authorize"))}
    response = client.post("/strava/connect", json=payload)
    assert response.status_code == 200
    assert response.json() == {"connected": True}
    assert client.post("/strava/connect", json=payload).status_code == 422
    assert FakeStravaSync.exchanges == ["auth-code"]


def test_connect_failure_is_sanitized_and_consumes_state(client, fake_strava):
    fake_strava.connect_should_fail = True
    payload = {"code": "bad", "state": _state(client.get("/strava/authorize"))}
    response = client.post("/strava/connect", json=payload)
    assert response.status_code == 503
    assert "sensitive provider response" not in response.text
    assert client.post("/strava/connect", json=payload).status_code == 422


def test_connect_rate_limit_is_sanitized(client, monkeypatch):
    def limit(self, code):
        raise StravaRateLimitError("sensitive provider response")

    monkeypatch.setattr(FakeStravaSync, "exchange_code", limit)
    response = client.post("/strava/connect", json={"code": "x", "state": _state(client.get("/strava/authorize"))})
    assert response.status_code == 429
    assert "sensitive" not in response.text


def test_connect_rejects_other_user_and_missing_state(client, monkeypatch):
    state = _state(client.get("/strava/authorize"))
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "someone-else")
    wrong_user = client.post("/strava/connect", json={"code": "secret-auth-code", "state": state})
    missing = client.post("/strava/connect", json={"code": "secret-auth-code"})
    assert wrong_user.status_code == missing.status_code == 422
    assert "secret-auth-code" not in missing.text
    assert FakeStravaSync.exchanges == []
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "test-user")
    assert client.post("/strava/connect", json={"code": "x", "state": state}).status_code == 200


def test_status_connected(client):
    response = client.get("/strava/status")
    assert response.status_code == 200
    assert response.json() == {"connected": True, "needs_reconnect": False, "last_sync_at": None}


def test_status_not_connected(client, fake_strava):
    fake_strava.status_response = {"connected": False, "needs_reconnect": True, "last_sync_at": "2026-12-20T08:00:00+00:00"}
    response = client.get("/strava/status")
    assert response.json() == fake_strava.status_response


def test_disconnect(client):
    state = _state(client.get("/strava/authorize"))
    response = client.post("/strava/disconnect")
    assert response.status_code == 200
    assert response.json() == {"connected": False}
    assert client.post("/strava/connect", json={"code": "x", "state": state}).status_code == 422
    assert FakeStravaSync.exchanges == []


def test_activity_match_no_match(client):
    response = client.post("/strava/activity-match", json={"session": _session_payload()})
    assert response.status_code == 200
    assert response.json()["matched"] is False


def test_activity_match_found(client, fake_strava):
    fake_strava.activity_match_response = {
        "matched": True,
        "activity_id": 555,
        "title": "Morning Run",
        "distance_km": 14.0,
        "duration_min": 60.0,
        "avg_pace_sec_per_km": 264.0,
        "average_heartrate": 138.0,
        "max_heartrate": 164.0,
        "elevation_gain_m": 62.0,
        "felt_note": "pesante nelle ultime due",
        "plan_note": "Passo un filo più lento col battito più alto: la prossima ripetuta la ammorbidisco di 5\"/km.",
        "gear_id": "g1",
        "gear_name": "Endorphin Speed 3",
    }
    response = client.post("/strava/activity-match", json={"session": _session_payload()})
    body = response.json()
    assert body["matched"] is True
    assert body["gear_name"] == "Endorphin Speed 3"
    assert body["plan_note"].startswith("Passo un filo")


def test_activity_matches_batch_keyed_by_date(client, fake_strava):
    fake_strava.activity_match_response = {"matched": True, "activity_id": 555}
    response = client.post(
        "/strava/activity-matches",
        json={"sessions": [_session_payload(day=10), _session_payload(day=12)]},
    )
    assert response.status_code == 200
    matches = response.json()["matches"]
    assert set(matches.keys()) == {"2026-08-10", "2026-08-12"}
    assert matches["2026-08-10"]["matched"] is True
    assert matches["2026-08-10"]["activity_id"] == 555


def test_shoes_lists_wear(client, fake_strava):
    fake_strava.shoes_response = [
        {"id": "g1", "name": "Endorphin Speed 3", "distance_km": 512.0, "wear_percent": 73.1, "weeks_remaining": 3, "retired": False}
    ]
    response = client.get("/strava/shoes")
    assert response.status_code == 200
    shoes = response.json()["shoes"]
    assert shoes[0]["wear_percent"] == 73.1


def test_retire_shoe(client):
    response = client.post("/strava/shoes/g1/retire")
    assert response.status_code == 200
    assert response.json() == {"id": "g1", "retired": True}


def test_shoes_requires_connection(client, fake_strava):
    fake_strava.shoes_should_fail = True
    response = client.get("/strava/shoes")
    assert response.status_code == 409
    assert response.json()["category"] == "strava_not_connected"


@pytest.mark.parametrize("endpoint", ["/strava/authorize", "/strava/shoes"])
def test_strava_missing_configuration(client, monkeypatch, tmp_path, endpoint):
    monkeypatch.delenv("STRAVA_CLIENT_ID", raising=False)
    monkeypatch.delenv("STRAVA_CLIENT_SECRET", raising=False)
    monkeypatch.setattr(routes_strava, "StravaSync", strava_sync.StravaSync)

    @contextmanager
    def paths(user_id):
        yield tmp_path / "tokens.json", tmp_path / "shoes.json"

    monkeypatch.setattr(routes_strava, "materialized_strava_paths", paths)
    response = client.get(endpoint)
    assert response.status_code == 503
    assert response.json()["category"] == "integration_unavailable"


def test_strava_keeps_401_for_passo_authentication(client, monkeypatch):
    monkeypatch.delenv("DEV_AUTH_BYPASS_USER_ID")
    response = client.get("/strava/shoes")
    assert response.status_code == 401
    assert response.json()["category"] == "auth_failed"


def test_athlete_returns_name_and_photo(client, fake_strava):
    fake_strava.athlete_response = {"name": "Samuele Valente", "image_url": "https://cdn.strava.com/a.jpg"}
    response = client.get("/strava/athlete")
    assert response.status_code == 200
    assert response.json() == {"name": "Samuele Valente", "image_url": "https://cdn.strava.com/a.jpg"}


def test_athlete_is_cached_between_requests(client, fake_strava):
    """The avatar is on nearly every screen -- it must not cost a Strava call each time."""
    client.get("/strava/athlete")
    fake_strava.athlete_response = {"name": "Qualcun Altro", "image_url": None}
    assert client.get("/strava/athlete").json()["name"] == "Samuele Valente"

    # ...unless the caller explicitly asks again (the app's manual refresh).
    assert client.get("/strava/athlete", params={"refresh": "true"}).json()["name"] == "Qualcun Altro"


def test_connecting_drops_the_previous_athlete(client, fake_strava):
    client.get("/strava/athlete")
    fake_strava.athlete_response = {"name": "Qualcun Altro", "image_url": None}
    client.post("/strava/connect", json={"code": "auth-code", "state": _state(client.get("/strava/authorize"))})

    assert client.get("/strava/athlete").json()["name"] == "Qualcun Altro"
