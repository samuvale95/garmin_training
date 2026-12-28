from contextlib import contextmanager, nullcontext
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from training_plan import admins, backfill, db, garmin_push, history
from training_plan.api import garmin_session, jobs, routes_plan, user_tokenstore


@pytest.fixture
def client(monkeypatch):
    app = FastAPI()
    app.include_router(routes_plan.router)
    app.dependency_overrides[routes_plan.current_user_id] = lambda: "u"
    monkeypatch.setattr(jobs, "job_store", jobs.SyncJobStore())
    monkeypatch.setattr(routes_plan, "job_store", jobs.job_store)
    return TestClient(app)


@pytest.mark.parametrize(("path", "reason", "cooldown", "status", "category"), [
    ("/plan/sync", None, False, 409, "auth_failed"),
    ("/plan/sync", "integration_unavailable", False, 503, "integration_unavailable"),
    ("/plan/sync", "auth_failed", True, 409, "auth_failed"),
    ("/plan/diff", "auth_failed", True, 409, "auth_failed"),
    ("/plan/sync", "rate_limited", True, 429, "rate_limited"),
    ("/plan/diff", "rate_limited", True, 429, "rate_limited"),
])
def test_plan_errors_before_job_start(client, monkeypatch, path, reason, cooldown, status, category):
    monkeypatch.setattr(garmin_session, "status", lambda _: {
        "connected": False, "reason": reason, "cooldown_active": cooldown, "retry_after_seconds": 60,
    })
    response = client.post(path)
    assert response.status_code == status
    assert response.json()["category"] == category
    if cooldown:
        assert response.json()["retry_after_seconds"] == 60
    assert not jobs.job_store._jobs


def test_readonly_manual_sync_starts_no_job_or_error_pollution(client, monkeypatch):
    monkeypatch.setenv("PASSO_GARMIN_READONLY", "1")
    monkeypatch.setattr(garmin_session, "status", lambda _: {"connected": True})
    monkeypatch.setattr(garmin_push, "record_run_error", lambda *args: pytest.fail("unexpected job error"))
    response = client.post("/plan/sync")
    assert response.status_code == 409
    assert response.json()["category"] == "read_only"
    assert not jobs.job_store._jobs


@pytest.mark.parametrize(("failure", "status", "category"), [
    (user_tokenstore.GarminReconnectRequired, 409, "auth_failed"),
    (user_tokenstore.GarminCredentialsUnavailable, 503, "integration_unavailable"),
])
def test_diff_classifies_credential_changes_after_preflight(client, monkeypatch, failure, status, category):
    monkeypatch.setattr(garmin_session, "status", lambda _: {"connected": True})

    def run(*args):
        raise failure()

    monkeypatch.setattr(garmin_session, "run", run)
    response = client.post("/plan/diff")
    assert (response.status_code, response.json()["category"]) == (status, category)


def test_session_lock_explicitly_unlocks_on_error(monkeypatch):
    calls = []

    def execute(query, params=None):
        if query.startswith("SELECT"):
            calls.append((query, params))
        return SimpleNamespace(fetchone=lambda: (True,))

    @contextmanager
    def connect(*args, **kwargs):
        yield SimpleNamespace(execute=execute, transaction=nullcontext)

    monkeypatch.setenv("PASSO_GARMIN_LOCK_DATABASE_URL", "host=unused.invalid port=5432")
    monkeypatch.setattr(db.psycopg, "connect", connect)
    with pytest.raises(ValueError):
        with garmin_push.sync_lock("u") as acquired:
            assert acquired
            raise ValueError("body")
    assert len(calls) == 2
    assert "pg_advisory_unlock(" in calls[1][0]
    assert calls[0][1] == calls[1][1]


def test_lock_contention_is_bounded_and_backs_off(monkeypatch):
    monkeypatch.setattr(jobs, "garmin_readonly", lambda: False)
    monkeypatch.setattr(jobs, "check_connection", lambda _: True)
    attempts, waits = [], []

    @contextmanager
    def busy(user_id):
        attempts.append(user_id)
        if len(attempts) > 10:
            pytest.fail("lock attempted indefinitely")
        yield False

    monkeypatch.setattr(garmin_push, "sync_lock", busy)
    clock = [0.0]

    def sleep(seconds):
        waits.append(seconds)
        clock[0] += seconds

    monkeypatch.setattr(jobs.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(jobs.time, "sleep", sleep)
    store = jobs.SyncJobStore()
    result = store._work(jobs.SyncJob("job", "u"), True, None)
    assert result[2] == "sync_running"
    assert len(attempts) < 10 and waits[1] > waits[0]


@pytest.mark.parametrize(("linked", "description", "warns"), [
    (False, "Allenamento di terzi", True),
    (True, "Allenamento di terzi", True),
    (True, "[Passo:saved]\nCorsa", False),
])
def test_deletion_warns_when_garmin_origin_cannot_be_verified(client, monkeypatch, linked, description, warns):
    session_id = str(uuid4())
    removed, reads = [], []
    monkeypatch.setattr(routes_plan.programs, "delete_session", lambda *args: removed.append(args))
    monkeypatch.setattr(garmin_push, "garmin_readonly", lambda: False)
    monkeypatch.setattr(garmin_push, "_fresh_link", lambda *_: (
        {"workout_id": 1, "managed_token": "saved"} if linked else {"workout_id": 1, "status": "adopted"}
    ))

    def read(workout_id):
        reads.append(workout_id)
        return {"description": description}

    sync = SimpleNamespace(workout_json=read)
    monkeypatch.setattr(garmin_session, "run", lambda _, work: work(sync))
    response = client.delete(f"/plan/sessions/{session_id}")
    assert response.status_code == 200 and response.json()["ok"]
    if warns:
        assert isinstance(response.json().get("warning"), str)
    else:
        assert "warning" not in response.json()
    assert removed == [("u", session_id)]
    assert reads == ([1] if linked else [])


def test_backfill_logs_in_with_user_state(monkeypatch, tmp_path):
    tokenstore = tmp_path / "tokens"
    tokenstore.mkdir()
    (tokenstore / "session").write_text("fake")
    seen = []

    class Garmin:
        def __init__(self, *, tokenstore, state_path=None, **_):
            self.state_path = state_path

        def login(self):
            seen.append(self.state_path)

        def connection_status(self):
            return {"connected": True}

    @contextmanager
    def materialized(_):
        yield tokenstore

    monkeypatch.setattr(garmin_session, "GarminSync", Garmin)
    monkeypatch.setattr(garmin_session, "materialized_garmin_tokenstore", materialized)
    monkeypatch.setattr(history, "ensure_schema", lambda: None)
    monkeypatch.setattr(history, "resolve_duplicates", lambda *args: None)
    for user in ("a", "b"):
        backfill.run(user, wellness=False, activities=False, streams=False)
    assert seen == [str(garmin_session._login_state(user)) for user in ("a", "b")]


def test_schema_protects_food_plans_narratives_and_links_through_role_check(monkeypatch):
    protected = set()

    @contextmanager
    def connect():
        yield SimpleNamespace(execute=lambda *args: None)

    monkeypatch.setattr(db, "connect", connect)
    monkeypatch.setattr(db, "restrict_client_roles", lambda *args: None)
    monkeypatch.setattr(admins, "restrict_api_tables", lambda conn, *tables: protected.update(tables))
    db.ensure_schema()
    garmin_push.ensure_schema()
    assert protected == {
        "food_entry", "food_confirmation", "user_plan", "user_training_plan", "user_goal",
        "narrative_cache", "garmin_link", "garmin_move", "plan_renewal",
    }
