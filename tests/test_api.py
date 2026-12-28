import os
import time
from contextlib import contextmanager
from datetime import date, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from tests.test_garmin_push import FakeClient, FakeSync
from tests.test_programs import local_store  # noqa: F401 - isolated PostgreSQL schema
from training_plan import garmin_push, programs, service
from training_plan.api import app as fastapi_app
from training_plan.api import garmin_session
from training_plan.garmin_sync import (
    CompletedActivity,
    DeleteResult,
    GarminMfaRequiredError,
    GarminRateLimitError,
    GarminSyncError,
    PlanDiff,
    ScheduledWorkout,
    SyncResult,
)


class FakeGarminSync:
    instances: list["FakeGarminSync"] = []
    login_should_fail = False
    login_should_rate_limit = False
    login_mfa_state: dict | None = None
    resume_should_fail = False
    status_response = {"connected": True, "cooldown_active": False, "retry_after_seconds": 0, "reason": None}
    profile_response = {"name": "Samuele Valente", "image_url": "https://garmin.example/p.png"}

    def __init__(
        self,
        email=None,
        password=None,
        tokenstore=None,
        state_path=None,
        prompt_mfa=None,
        return_on_mfa=False,
    ):
        self.email = email
        self.password = password
        self.prompt_mfa = prompt_mfa
        self.return_on_mfa = return_on_mfa
        self.logged_in = False
        self.calls: list = []
        FakeGarminSync.instances.append(self)

    def login(self) -> None:
        self.calls.append("login")
        if FakeGarminSync.login_should_rate_limit:
            raise GarminRateLimitError("rate limited")
        if FakeGarminSync.login_should_fail:
            raise GarminSyncError("bad credentials")
        if FakeGarminSync.login_mfa_state is not None and self.return_on_mfa:
            raise GarminMfaRequiredError("mfa required", FakeGarminSync.login_mfa_state)
        self.logged_in = True

    def resume_login(self, client_state: dict, mfa_code: str) -> None:
        self.calls.append(("resume_login", client_state, mfa_code))
        if FakeGarminSync.resume_should_fail:
            raise GarminSyncError("invalid mfa code")
        self.logged_in = True

    def connection_status(self) -> dict:
        return FakeGarminSync.status_response

    def disconnect(self) -> None:
        self.logged_in = False

    def user_profile(self) -> dict:
        return FakeGarminSync.profile_response

    def diff_plan(self, sessions, check_content=False):
        return PlanDiff(to_create=list(sessions), already_present=[], extra_on_garmin=[])

    def list_scheduled_workouts(self, start, end):
        return [ScheduledWorkout(1, 10, date(2026, 8, 1), "running", "Easy Run")]

    def list_activities(self, start, end):
        return [CompletedActivity(1, date(2026, 8, 1), "running", "Morning Run", 10.0, 50.0)]

    def select_workouts(self, workouts, sport=None, title_match=None):
        return workouts

    def delete_all(self, workouts, *, confirm_external_ids, managed_tokens, passo_entries):
        assert confirm_external_ids == [10]
        return [DeleteResult(workout=w, success=True) for w in workouts]

    def create_and_schedule(self, session):
        return SyncResult(session=session, success=True)

    def replace_session(self, change):
        return SyncResult(session=change.session, success=True)


@pytest.fixture(autouse=True)
def fake_garmin(monkeypatch, tmp_path):
    FakeGarminSync.instances = []
    FakeGarminSync.login_should_fail = False
    FakeGarminSync.login_should_rate_limit = False
    FakeGarminSync.login_mfa_state = None
    FakeGarminSync.resume_should_fail = False
    FakeGarminSync.status_response = {
        "connected": True, "cooldown_active": False, "retry_after_seconds": 0, "reason": None
    }
    FakeGarminSync.profile_response = {"name": "Samuele Valente", "image_url": "https://garmin.example/p.png"}
    garmin_session._pending_mfa.clear()
    monkeypatch.setattr(service, "GarminSync", FakeGarminSync)
    # The shared session holder builds its own GarminSync (see api/garmin_session.py),
    # so it needs the fake too or the API would try to reach the real Garmin.
    monkeypatch.setattr(garmin_session, "GarminSync", FakeGarminSync)

    @contextmanager
    def _fake_tokenstore(_user_id, *, replace=False):
        yield tmp_path

    monkeypatch.setattr(garmin_session, "materialized_garmin_tokenstore", _fake_tokenstore)
    monkeypatch.setattr(garmin_push, "connection_metadata",
                        lambda _user_id: {"has_credentials": True, "last_push_at": None})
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


def _session_payload(day=1, title="Easy run", sport="running"):
    return {"date": f"2026-08-{day:02d}", "sport": sport, "title": title, "steps": []}


# ---- /plan/parse -----------------------------------------------------------------------------


def test_parse_plan_valid_yaml_text(client):
    yaml_text = "sessions:\n  - date: '2026-08-01'\n    sport: running\n    title: Easy run\n"
    response = client.post("/plan/parse", data={"yaml_text": yaml_text})
    assert response.status_code == 200
    sessions = response.json()["sessions"]
    assert len(sessions) == 1
    assert sessions[0]["title"] == "Easy run"


def test_parse_plan_invalid_yaml_returns_per_line_errors(client):
    yaml_text = "sessions:\n  - sport: running\n"
    response = client.post("/plan/parse", data={"yaml_text": yaml_text})
    assert response.status_code == 422
    body = response.json()
    assert body["category"] == "validation_failed"
    assert body["details"]


def test_parse_plan_requires_file_or_text(client):
    # Missing input is the contract's 422 with the public error shape, like every other
    # invalid input (docs/DB_FIRST_SPEC.md, "Contratto REST").
    response = client.post("/plan/parse")
    assert response.status_code == 422
    assert response.json()["category"] == "validation_failed"
    assert response.json()["details"] == ["Invia un file o testo YAML"]


def test_parse_plan_returns_repeat_blocks_as_blocks(client):
    """A session's steps are a heterogeneous list over the wire, and the two shapes
    are told apart by their fields alone -- so the block must survive serialization
    instead of being coerced into (or dropped by) the plain-step shape."""
    yaml_text = (
        "sessions:\n"
        "  - date: '2026-08-01'\n"
        "    sport: running\n"
        "    title: Ripetute\n"
        "    steps:\n"
        "      - type: warmup\n"
        "        duration_type: time\n"
        "        duration_value: 10\n"
        "      - repeat: 6\n"
        "        steps:\n"
        "          - type: interval\n"
        "            duration_type: distance\n"
        "            duration_value: 1.0\n"
        "          - type: recovery\n"
        "            duration_type: time\n"
        "            duration_value: 2\n"
        "            target_pace: '6:30-6:00'\n"
    )
    response = client.post("/plan/parse", data={"yaml_text": yaml_text})

    assert response.status_code == 200
    steps = response.json()["sessions"][0]["steps"]
    assert steps[0]["type"] == "warmup"
    assert steps[1]["reps"] == 6
    assert [s["type"] for s in steps[1]["steps"]] == ["interval", "recovery"]
    assert steps[1]["steps"][1]["target_pace"] == {"slower_sec_per_km": 390, "faster_sec_per_km": 360}


# ---- /plan/diff and /plan/sync ---------------------------------------------------------------
#
# Both read the sessions from the database and ignore whatever the client sends
# (docs/DB_FIRST_SPEC.md, REST table: `/plan/diff`, `/plan/sync`), so these seed an
# isolated local schema and watch what reaches an in-memory Garmin calendar.


class CalendarSync(FakeSync):
    """`GarminSync`'s own payload building over an in-memory calendar; one calendar per
    test, shared by every short-lived session the API opens."""

    calendar_client: FakeClient

    def __init__(self, **_kwargs):
        self._client = CalendarSync.calendar_client

    def login(self):
        if FakeGarminSync.login_should_fail:
            raise GarminSyncError("bad credentials")

    def connection_status(self):
        return FakeGarminSync.status_response


@pytest.fixture
def garmin_calendar(local_store, monkeypatch):
    monkeypatch.delenv("PASSO_GARMIN_READONLY", raising=False)  # the calendar is fake
    monkeypatch.setenv("PASSO_GARMIN_LOCK_DATABASE_URL", os.environ["PASSO_TEST_DATABASE_URL"])
    monkeypatch.setattr(garmin_push, "WRITE_PAUSE_S", 0)
    # The push after commit is covered elsewhere; here only the explicit request runs.
    monkeypatch.setattr(programs, "calendar_changed", lambda _user_id: None)
    CalendarSync.calendar_client = FakeClient()
    monkeypatch.setattr(garmin_session, "GarminSync", CalendarSync)
    return CalendarSync.calendar_client


def _day(offset=1):
    return (date.today() + timedelta(days=offset)).isoformat()


def _stored(title="Easy run", offset=1):
    return programs.create_session("test-user", {
        "date": _day(offset), "sport": "running", "title": title,
        "steps": [{"type": "interval", "duration_type": "time", "duration_value": 30}],
    } | {"acknowledge_insufficient_data": True})


def _sync(client, body=None):
    response = client.post("/plan/sync", json=body or {})
    assert response.status_code == 200
    status = _poll_until_finished(client, response.json()["job_id"])
    assert status["status"] == "done", status
    return status


def test_diff_plan_returns_categorized_sessions(client, garmin_calendar):
    _stored()
    response = client.post("/plan/diff", json={"sessions": [_session_payload(title="Contraffatta")],
                                               "check_content": False})
    assert response.status_code == 200
    body = response.json()
    assert [s["title"] for s in body["to_create"]] == ["Easy run"]
    assert body["already_present"] == []
    assert body["changed"] == []
    assert body["to_remove"] == []
    assert garmin_calendar.uploads == 0  # a preview writes nothing


def test_sync_job_runs_to_completion(client, garmin_calendar):
    _stored("Uno", 1)
    _stored("Due", 2)

    external = garmin_calendar.upload_workout({"workoutName": "Esterno"})["workoutId"]
    garmin_calendar.schedule_workout(external, _day(3))
    status = _sync(client, {"to_create": [_session_payload(title="Contraffatta")],
                            "changed": [{"workout_id": external}], "confirm_external_ids": [external]})

    assert status["completed"] == 2
    assert all(item["status"] == "ok" for item in status["items"])
    assert garmin_calendar.calendar() == [(_day(1), "Uno"), (_day(2), "Due"), (_day(3), "Esterno")]


def test_sync_job_supports_a_single_created_session(client, garmin_calendar):
    _stored()
    assert _sync(client)["items"] == [
        {"date": _day(1), "sport": "running", "title": "Easy run", "kind": "create", "status": "ok", "error": None}
    ]


def test_sync_job_replaces_an_edited_session(client, garmin_calendar):
    stored = _stored()
    _sync(client)
    assert client.patch(f"/plan/sessions/{stored['id']}", json={"title": "Edited title"}).status_code == 200

    status = _sync(client)

    assert [(item["kind"], item["status"]) for item in status["items"]] == [("replace", "ok")]
    assert garmin_calendar.calendar() == [(_day(1), "Edited title")]


@pytest.mark.parametrize("linked_user", ["another-user", "test-user"])
def test_direct_delete_checks_the_marker_against_the_current_users_link(client, garmin_calendar, linked_user):
    day, token = _day(), "test-managed-token"
    workout_id = garmin_calendar.upload_workout(
        {"workoutName": "Corsa", "description": f"[Passo:{token}]"}
    )["workoutId"]
    schedule_id = garmin_calendar.schedule_workout(workout_id, day)["workoutScheduleId"]
    garmin_push._save_link(linked_user, str(uuid4()), workout_id=workout_id, managed_token=token)
    response = client.post("/garmin/deletions/apply", json={"workouts": [
        {"scheduled_workout_id": schedule_id, "workout_id": workout_id,
         "date": day, "sport": "running", "title": "Corsa"}
    ]})
    if linked_user == "test-user":
        assert response.status_code == 200 and response.json()["results"][0]["success"]
        assert garmin_calendar.calendar() == []
    else:
        assert response.status_code == 409 and response.json()["category"] == "external_workout"
        assert garmin_calendar.calendar() == [(day, "Corsa")]


def test_sync_job_supports_a_single_replaced_session():
    """10b edit mode drives `/plan/sync` with a one-item `changed` list, using
    placeholder local/remote hashes -- confirms `ChangedSessionIn.to_model()` accepts
    them without complaint (they're diff-display-only, per garmin_sync.py)."""
    from training_plan.api import schemas

    changed_in = schemas.ChangedSessionIn(
        session=schemas.TrainingSessionIn(**_session_payload(title="Edited title")),
        scheduled_workout_id=1,
        workout_id=10,
        workout_date=date(2026, 8, 1),
        workout_sport="running",
        workout_title="Easy run",
    )
    model = changed_in.to_model()
    assert model.local_hash == ""
    assert model.remote_hash == ""
    assert model.session.title == "Edited title"


def test_deletion_apply_supports_a_single_workout(client, monkeypatch):
    """10b's edit-mode trash icon drives `/garmin/deletions/apply` with exactly the
    one scheduled workout being edited, reusing the existing deletion-apply path."""
    workout = {"scheduled_workout_id": 1, "workout_id": 10, "date": "2026-08-01", "sport": "running", "title": "Easy Run"}
    monkeypatch.delenv("PASSO_GARMIN_READONLY", raising=False)
    response = client.post("/garmin/deletions/apply", json={"workouts": [workout], "confirm_external_ids": [10]})
    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 1
    assert results[0]["success"] is True


def test_sync_status_unknown_job_404(client):
    assert client.get("/plan/sync/does-not-exist").status_code == 404


def test_cancel_unknown_job_404(client):
    assert client.post("/plan/sync/does-not-exist/cancel").status_code == 404


def test_sync_job_reports_auth_failure(client, fake_garmin, garmin_calendar):
    _stored()
    fake_garmin.login_should_fail = True
    response = client.post("/plan/sync", json={})
    job_id = response.json()["job_id"]

    status = _poll_until_finished(client, job_id)

    assert status["status"] == "failed"
    assert status["failure_category"] == "auth_failed"
    assert garmin_calendar.uploads == 0


@pytest.mark.parametrize(
    "reason, status, category",
    [("integration_unavailable", 503, "integration_unavailable"), (None, 409, "auth_failed")],
)
def test_explicit_sync_tells_unavailable_from_disconnected(client, fake_garmin, monkeypatch, reason, status, category):
    # docs/DB_FIRST_SPEC.md, REST table, `/plan/sync`: 409 when disconnected, 503 when the
    # integration cannot be used (reconnecting would not help).
    monkeypatch.delenv("PASSO_GARMIN_READONLY", raising=False)  # nothing is reached
    fake_garmin.status_response = {
        "connected": False, "cooldown_active": False, "retry_after_seconds": 0, "reason": reason
    }
    for path in ("/plan/diff", "/plan/sync"):
        response = client.post(path, json={})
        assert (response.status_code, response.json()["category"]) == (status, category), path


def _poll_until_finished(client, job_id, timeout=5.0):
    deadline = time.monotonic() + timeout
    status = client.get(f"/plan/sync/{job_id}").json()
    while status["status"] == "running" and time.monotonic() < deadline:
        time.sleep(0.02)
        status = client.get(f"/plan/sync/{job_id}").json()
    return status


# ---- /garmin/connect + /garmin/status ------------------------------------------------------


def test_garmin_connect_success(client):
    response = client.post("/garmin/connect", json={"email": "a@example.com", "password": "x"})
    assert response.status_code == 200
    assert response.json() == {"connected": True, "mfa_required": False}


def test_garmin_connect_mfa_flow(client, fake_garmin):
    fake_garmin.login_mfa_state = {"flow": "portal", "cookies": []}
    first = client.post("/garmin/connect", json={"email": "a@example.com", "password": "x"})
    assert first.status_code == 200
    assert first.json() == {"connected": False, "mfa_required": True}

    second = client.post("/garmin/connect/mfa", json={"mfa_code": "123456"})
    assert second.status_code == 200
    assert second.json() == {"connected": True, "mfa_required": False}
    assert ("resume_login", {"flow": "portal", "cookies": []}, "123456") in fake_garmin.instances[-1].calls


def test_garmin_connect_mfa_missing_or_expired_returns_409(client):
    response = client.post("/garmin/connect/mfa", json={"mfa_code": "123456"})
    assert response.status_code == 409
    assert response.json()["category"] == "auth_failed"


def test_garmin_connect_auth_failure(client, fake_garmin):
    fake_garmin.login_should_fail = True
    response = client.post("/garmin/connect", json={"email": "a@example.com", "password": "wrong"})
    assert response.status_code == 409
    assert response.json()["category"] == "auth_failed"


def test_garmin_connect_rate_limited(client, fake_garmin):
    fake_garmin.login_should_rate_limit = True
    response = client.post("/garmin/connect", json={"email": "a@example.com", "password": "x"})
    assert response.status_code == 429
    assert response.json()["category"] == "rate_limited"


def test_garmin_status_connected(client):
    response = client.get("/garmin/status")
    assert response.status_code == 200
    assert response.json()["connected"] is True
    assert response.json()["needs_reconnect"] is False
    assert response.json()["last_push_at"] is None


def test_garmin_status_cooldown(client, fake_garmin):
    fake_garmin.status_response = {
        "connected": False, "cooldown_active": True, "retry_after_seconds": 842, "reason": "rate_limited"
    }
    body = client.get("/garmin/status").json()
    assert body["cooldown_active"] is True
    assert body["retry_after_seconds"] == 842


def test_garmin_profile_returns_name_and_photo(client, fake_garmin):
    fake_garmin.profile_response = {"name": "Samuele Valente", "image_url": "https://garmin.example/p.png"}
    response = client.get("/garmin/profile")
    assert response.status_code == 200
    assert response.json() == {"name": "Samuele Valente", "image_url": "https://garmin.example/p.png"}


def test_garmin_profile_allows_a_nameless_account(client, fake_garmin):
    """An account with nothing filled in is a normal answer, not an error: the client
    falls back to initials or a placeholder on its own."""
    fake_garmin.profile_response = {"name": None, "image_url": None}
    assert client.get("/garmin/profile").json() == {"name": None, "image_url": None}


def test_garmin_profile_is_cached_between_requests(client, fake_garmin):
    client.get("/garmin/profile")
    fake_garmin.profile_response = {"name": "Qualcun Altro", "image_url": None}
    assert client.get("/garmin/profile").json()["name"] == "Samuele Valente"

    assert client.get("/garmin/profile", params={"refresh": "true"}).json()["name"] == "Qualcun Altro"


# ---- /garmin/workouts, /garmin/deletions/* ---------------------------------------------------


def test_list_workouts(client):
    response = client.get("/garmin/workouts", params={"start": "2026-08-01", "end": "2026-08-31"})
    assert response.status_code == 200
    assert len(response.json()["workouts"]) == 1


def test_list_activities(client):
    response = client.get("/garmin/activities", params={"start": "2026-08-01", "end": "2026-08-31"})
    assert response.status_code == 200
    activities = response.json()["activities"]
    assert len(activities) == 1
    assert activities[0]["distance_km"] == 10.0


def test_deletion_preview_and_apply(client, monkeypatch):
    preview = client.post("/garmin/deletions/preview", json={"start": "2026-08-01", "end": "2026-08-31"}).json()
    assert len(preview["selected"]) == 1

    monkeypatch.delenv("PASSO_GARMIN_READONLY", raising=False)
    applied = client.post("/garmin/deletions/apply", json={"workouts": preview["selected"], "confirm_external_ids": [10]})
    assert applied.status_code == 200
    results = applied.json()["results"]
    assert results[0]["success"] is True
