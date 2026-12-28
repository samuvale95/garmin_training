"""Defensive regressions using in-memory DB and Garmin doubles."""

import importlib
import json
import os
from types import SimpleNamespace
from contextlib import nullcontext
from datetime import date
from uuid import uuid4

import jsonschema
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from training_plan import athlete, body_insights, db, mcp_tokens, programs
from training_plan.api import garmin_session, mcp_server
from training_plan.garmin_sync import (
    CompletedActivity,
    GarminConnectAuthenticationError,
    GarminConnectConnectionError,
    GarminRateLimitError,
    GarminSync,
    GarminSyncError,
)

cache_module = importlib.import_module("training_plan.api.cache")
app_module = importlib.import_module("training_plan.api.app")


@pytest.fixture(autouse=True)
def no_cache_snapshots(monkeypatch):
    # Exercise the real read/write helpers while keeping the shared cache cleanup local.
    monkeypatch.setattr(cache_module, "_drop_snapshots", lambda *args: None)
    monkeypatch.setattr(db, "invalidate_narrative_cache", lambda *args: None)


class QueryResult(list):
    def fetchone(self):
        return next(iter(self), None)


@pytest.fixture
def snapshot_store(monkeypatch):
    snapshot = {}

    def execute(query, params):
        if query.lstrip().startswith("INSERT"):
            snapshot[tuple(params[:3])] = params[3]
            return QueryResult()
        value = snapshot.get(tuple(params))
        return QueryResult([(memoryview(value), 1)]) if value is not None else QueryResult()

    monkeypatch.setattr(db, "connect", lambda: nullcontext(SimpleNamespace(execute=execute)))
    return snapshot


@pytest.mark.parametrize(("namespace", "value"), [
    ("garmin:profile", {"name": "Ada"}),
    ("garmin:activities", [CompletedActivity(1, date(2026, 12, 1), "running", "Run", 5, 28)]),
    ("body:today", body_insights.BodySnapshot(date(2026, 12, 1), True, hrv_seven_day=[(date(2026, 11, 30), 58)])),
])
def test_snapshot_is_json_and_preserves_types(snapshot_store, namespace, value):
    cache_module._save_snapshot(namespace, "ada", None, value)
    json.loads(snapshot_store[namespace, "ada", "null"])
    assert cache_module._load_snapshot(namespace, "ada", None) == (value, 1)


def test_legacy_snapshot_is_a_miss(snapshot_store):
    # A legacy pickle containing an ordinary boolean.
    snapshot_store["garmin:profile", "ada", "null"] = b"\x80\x04\x88."
    assert cache_module._load_snapshot("garmin:profile", "ada", None) is None


@pytest.mark.parametrize("eligible", [True, False])
def test_athlete_schema_guards_rls_by_api_role(monkeypatch, caplog, eligible):

    protected = []

    def execute(query, params=None):
        if params:
            return QueryResult([("api_user", eligible)])
        return QueryResult()

    monkeypatch.setattr(db, "connect", lambda: nullcontext(SimpleNamespace(execute=execute, transaction=nullcontext)))
    monkeypatch.setattr(db, "restrict_client_roles", lambda conn, *tables: protected.extend(tables))
    athlete.ensure_schema()

    tables = {"athlete_data", "user_settings", "strava_oauth_state"}
    if eligible:
        assert set(protected) == tables
    else:
        assert protected == []
        assert all(table in caplog.text for table in tables)
        assert "api_user" in caplog.text


@pytest.fixture
def credentials(monkeypatch):
    key = Fernet.generate_key()
    monkeypatch.setenv("TOKEN_ENCRYPTION_KEY", key.decode())
    blob = Fernet(key).encrypt(b'{"garmin_tokens.json":"e30="}')
    rows = {"ada": (blob, False)}

    def execute(query, params):
        if query.startswith("SELECT"):
            return QueryResult([rows[params[0]]]) if params[0] in rows else QueryResult()
        if query.startswith("DELETE"):
            rows.pop(params[0], None)
        elif query.startswith("UPDATE") and "needs_reconnect = TRUE" in query:
            user_id, expected_blob = params
            if rows.get(user_id, (None,))[0] == expected_blob:
                rows[user_id] = (expected_blob, True)
        elif query.startswith("UPDATE") and "needs_reconnect = FALSE" in query:
            encrypted, user_id, expected_blob, replace = params
            row = rows.get(user_id)
            if row and row[0] == expected_blob and (replace or not row[1]):
                rows[user_id] = (encrypted, False)
        else:
            pytest.fail(f"unexpected credential write {query!s}")
        return QueryResult()

    monkeypatch.setattr(db, "connect", lambda: nullcontext(SimpleNamespace(execute=execute)))
    return rows, blob


@pytest.mark.parametrize(
    "failure", [404, 429, 503, TimeoutError(), GarminConnectAuthenticationError("DI token refresh failed: 500")],
)
def test_garmin_transient_errors_preserve_connection(monkeypatch, credentials, failure):

    monkeypatch.setattr(GarminSync, "login", lambda self: None)
    monkeypatch.setattr(GarminSync, "disconnect", lambda self: pytest.fail("unexpected disconnect"))
    if isinstance(failure, int):
        upstream = GarminConnectConnectionError("Provider error")
        upstream.response = SimpleNamespace(status_code=failure)
    else:
        upstream = failure

    def read(sync):
        raise GarminSyncError("Read failed") from upstream

    with pytest.raises(GarminSyncError):
        garmin_session.run("ada", read)
    rows, blob = credentials
    assert rows["ada"] == (blob, False)
    assert garmin_session.status("ada")["connected"] is True


def test_garmin_definitive_401_marks_reconnect_and_preserves_blob(monkeypatch, credentials):

    monkeypatch.setattr(GarminSync, "login", lambda self: None)
    upstream = GarminConnectConnectionError("Unauthorized")
    upstream.response = SimpleNamespace(status_code=401)

    def read(sync):
        raise GarminSyncError("Read failed") from upstream

    with pytest.raises(GarminSyncError):
        garmin_session.run("ada", read)
    rows, blob = credentials
    assert rows["ada"] == (blob, True)
    status = garmin_session.status("ada")
    assert status["connected"] is False
    assert status["needs_reconnect"] is True


def test_garmin_reconnect_replaces_refused_credentials(monkeypatch, credentials):
    rows, blob = credentials
    rows["ada"] = (blob, True)

    def login(sync):
        assert not sync._has_cached_tokens()
        sync._tokenstore_file().write_text('{"di_token": "new-session"}')

    monkeypatch.setattr(GarminSync, "login", login)
    assert garmin_session.connect("ada", "ada@example.com", "password") == "connected"
    assert rows["ada"][0] != blob
    assert rows["ada"][1] is False
    assert garmin_session.status("ada")["connected"] is True


def test_garmin_refusal_cannot_mark_a_concurrent_login(monkeypatch, credentials):
    rows, blob = credentials
    new_blob = Fernet(os.environ["TOKEN_ENCRYPTION_KEY"].encode()).encrypt(b'{"garmin_tokens.json":"e30="}')
    monkeypatch.setattr(GarminSync, "login", lambda self: None)

    def read(sync):
        rows["ada"] = (new_blob, False)
        upstream = GarminConnectConnectionError("Unauthorized")
        upstream.response = SimpleNamespace(status_code=401)
        raise GarminSyncError("Read failed") from upstream

    with pytest.raises(GarminSyncError):
        garmin_session.run("ada", read)
    assert new_blob != blob
    assert rows["ada"] == (new_blob, False)


@pytest.mark.parametrize("missing", [True, False])
def test_garmin_status_unavailable_preserves_encrypted_credentials(monkeypatch, credentials, missing):
    if missing:
        monkeypatch.delenv("TOKEN_ENCRYPTION_KEY")
    else:
        monkeypatch.setenv("TOKEN_ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "ada")
    monkeypatch.setattr(app_module.garmin_push, "connection_metadata",
                        lambda user_id: {"last_push_at": None, "has_credentials": True})
    response = TestClient(app_module.app).get("/garmin/status")
    assert response.status_code == 200
    assert response.json()["reason"] == "integration_unavailable"
    assert response.json()["needs_reconnect"] is False
    rows, blob = credentials
    assert rows["ada"] == (blob, False)


def test_failed_garmin_login_does_not_block_another_user(monkeypatch, credentials, tmp_path):
    import training_plan.garmin_sync as garmin_sync

    monkeypatch.setenv("GARMIN_LOGIN_STATE", str(tmp_path / "global.json"))

    class Provider:
        def __init__(self, *, email, **kwargs):
            self.email = email

        def login(self, **kwargs):
            raise GarminConnectAuthenticationError(self.email)

    monkeypatch.setattr(garmin_sync, "Garmin", Provider)
    alice, bob = str(uuid4()), str(uuid4())
    for _ in range(2):
        with pytest.raises(GarminSyncError) as refused:
            garmin_session.connect(alice, "alice", "bad-password")
        # The provider's text stays on the server side, on the cause.
        assert str(refused.value.__cause__) == "alice" and "alice" not in str(refused.value)
    assert garmin_session.status(alice)["cooldown_active"]
    assert garmin_session.status(bob)["cooldown_active"] is False
    with pytest.raises(GarminRateLimitError):
        garmin_session.connect(alice, "alice", "bad-password")
    with pytest.raises(GarminSyncError) as refused:
        garmin_session.connect(bob, "bob", "bad-password")
    assert str(refused.value.__cause__) == "bob"


def test_mcp_validate_requires_write_only():
    assert mcp_server.TOOLS["validate_draft"][1] == {"write"}


def test_mcp_validate_returns_complete_review(monkeypatch):
    draft_id = str(uuid4())
    review = {
        "token": str(uuid4()),
        "reviewed_on": "2026-12-01",
        "context_revision": 9,
        "status": "compatible",
        "conflicts": [],
        "warnings": [{"code": "past_date", "message": "Seduta con data passata", "date": "2026-11-30"}],
        "missing_data": [],
        "notes": [],
        "confirmations": [],
        "impact": {
            "added": [{"sport": "running", "title": "Corsa facile", "date": "2026-11-30"}],
            "removed": [],
            "preserved": [],
            "programs": [{"id": "default", "name": "Piano", "is_active": True}],
        },
    }
    draft = {"id": draft_id, "revision": 2, "kind": "program", "channel": "mcp",
             "status": "ready", "name": "Piano", "validation": review}
    monkeypatch.setattr(programs, "validate_draft", lambda *args: draft)
    monkeypatch.setattr(mcp_tokens, "mark_used", lambda principal: None)
    result = mcp_server._run_tool(
        mcp_tokens.Principal("ada", str(uuid4()), frozenset({"write"})),
        "validate_draft", {"draft_id": draft_id, "expected_revision": 1},
    )
    assert result["review"] == review
    jsonschema.validate(result, mcp_server.TOOLS["validate_draft"][0].output_schema)


def test_mcp_activation_delegates_current_impact_check_to_locked_service(monkeypatch):
    draft_id = str(uuid4())

    def activate(*args, channel=None):
        assert channel == "mcp"
        raise programs.PlanningError("Conferma la sostituzione nell’app", 409)

    monkeypatch.setattr(programs, "activate_draft", activate)
    monkeypatch.setattr(mcp_tokens, "mark_used", lambda principal: None)
    with pytest.raises(mcp_server.ToolFailure) as failure:
        mcp_server._run_tool(
            mcp_tokens.Principal("ada", str(uuid4()), frozenset({"activate"})),
            "activate_draft", {"draft_id": draft_id, "expected_revision": 2, "validation_token": "preview"},
        )
    assert failure.value.code == "confirm_in_app"


def test_mcp_expiry_schema_migrates_existing_rows_before_setting_not_null():
    schema = mcp_tokens.SCHEMA.lower()
    assert "default (now() + interval '90 days')" in schema
    assert schema.index("where expires_at is null") < schema.index("alter column expires_at set not null")


def test_mcp_exposes_the_specified_tools():
    assert set(mcp_server.TOOLS) == {
        "get_yaml_format", "list_programs", "list_program_sessions", "create_yaml_draft", "create_sessions_draft",
        "get_draft", "validate_draft", "activate_draft",
    }


def test_app_no_longer_schedules_a_second_push():
    assert all(
        getattr(middleware.kwargs.get("dispatch"), "__name__", None) != "_push_plan_to_garmin"
        for middleware in app_module.app.user_middleware
    )
    assert not hasattr(mcp_server, "configure")


def test_a_one_shot_command_does_not_leave_a_closed_pool_behind(monkeypatch):
    closed = []
    monkeypatch.setattr(db, "_pool", SimpleNamespace(close=lambda: closed.append(True)))
    db.close_pool()
    assert closed == [True] and db._pool is None
