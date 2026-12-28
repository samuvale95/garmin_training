"""Regression cases for the database-first backend review."""
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import date, timedelta
from importlib import import_module
from threading import Event
from time import monotonic, sleep
from types import SimpleNamespace
from uuid import uuid4

import psycopg
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from garminconnect import Garmin
from garminconnect.client import Client as GarminClient
from garminconnect.exceptions import GarminConnectAuthenticationError
from psycopg import sql
from psycopg.types.json import Jsonb

from training_plan import account, athlete, db, garmin_push, history, parser, plan_adaptation, plan_store, programs
from training_plan.agents import runtime, store as agent_store
from training_plan.api import garmin_session
from training_plan.api.jobs import SyncJob, job_store
from training_plan.garmin_sync import provider_http_status

from .test_account_profile_db import pg  # noqa: F401
from .test_parser import GOAL_SESSIONS
from .test_programs import activate, draft, session
from .test_table_protection import supabase_like  # noqa: F401

app_module = import_module("training_plan.api.app")


def test_explicit_inactive_program(pg):
    garmin_push.ensure_schema()
    db.ensure_plan("u", plan_id="off", name="In pausa")
    with pg() as conn:
        conn.execute("UPDATE user_training_plan SET is_active = FALSE WHERE id = 'off'")
    saved = programs.create_session("u", {
        **session(), "plan_id": "off", "acknowledge_insufficient_data": True,
    })
    assert saved["plan_id"] == "off" and saved["locked"]
    assert db.get_plan("u", "off").is_active is False


def test_revoked_garmin_login_falls_back_and_marks_credentials(pg, monkeypatch):
    key = Fernet.generate_key()
    monkeypatch.setenv("TOKEN_ENCRYPTION_KEY", key.decode())
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    blob = Fernet(key).encrypt(b'{"garmin_tokens.json":"e30="}')
    with pg() as conn:
        conn.execute("INSERT INTO garmin_credentials (user_id, blob) VALUES ('u', %s)", [blob])

    def refused(*args, **kwargs):
        raise GarminConnectAuthenticationError("No DI refresh token available")

    monkeypatch.setattr(Garmin, "login", refused)
    client = TestClient(app_module.app)
    assert client.get("/body/today").status_code == 200
    assert garmin_session.status("u")["needs_reconnect"] is True
    assert client.get("/garmin/workouts", params={"start": "2026-01-01", "end": "2026-01-02"}).status_code == 409
    with pg() as conn:
        assert conn.execute("SELECT blob, needs_reconnect FROM garmin_credentials").fetchone() == (blob, True)


@pytest.mark.parametrize(("http_status", "expected"), [(400, 401), (401, 401), (403, 401), (429, 429), (500, 500)])
def test_garmin_di_refresh_status_from_installed_library(monkeypatch, http_status, expected):
    client = GarminClient()
    client.di_client_id = "test-client"
    client.di_refresh_token = "test-token"
    monkeypatch.setattr(client, "_di_token_post", lambda *args: SimpleNamespace(
        ok=False, status_code=http_status, text="",
    ))
    with pytest.raises(GarminConnectAuthenticationError) as refusal:
        client._refresh_di_token()
    assert provider_http_status(refusal.value) == expected


def test_delete_blocks_late_writer_with_earlier_snapshot(pg, monkeypatch):
    from training_plan import garmin_push

    @contextmanager
    def available(_):
        yield True

    monkeypatch.setattr(garmin_push, "sync_lock", available)
    athlete.update_settings("deleted", {"theme": "notte"})
    with pg() as old:
        old.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        assert old.execute("SELECT count(*) FROM wellness_day").fetchone() == (0,)
        assert account.delete_account("deleted", None, "ELIMINA")["deleted"]
        with pytest.raises(psycopg.Error):
            old.execute("INSERT INTO wellness_day (user_id, day) VALUES ('deleted', CURRENT_DATE)")
        old.rollback()
    with pytest.raises(psycopg.Error):
        history.save_activity("deleted", "garmin", 5, date.today(), {"sport": "running"})
    athlete.update_settings("new-id", {"theme": "notte"})
    assert athlete.get_settings("new-id")["theme"] == "notte"


def test_delete_cancels_job_and_waits_for_inflight_write(pg, monkeypatch):
    from training_plan import garmin_push

    active = SyncJob("test-job", "u")
    monkeypatch.setitem(job_store._active, "u", active)
    entered = Event()

    @contextmanager
    def active_remote_lock(_):
        entered.set()
        yield True

    monkeypatch.setattr(garmin_push, "sync_lock", active_remote_lock)
    with ThreadPoolExecutor() as pool, pg() as writer:
        writer.execute("INSERT INTO wellness_day (user_id, day) VALUES ('u', CURRENT_DATE)")
        deleting = pool.submit(account.delete_account, "u", None, "ELIMINA")
        try:
            assert entered.wait(2)
            assert active.cancel_requested
            assert not deleting.done()
        finally:
            writer.commit()
        assert deleting.result(timeout=5)["deleted"]
    with pg() as conn:
        assert conn.execute("SELECT count(*) FROM wellness_day WHERE user_id = 'u'").fetchone() == (0,)


def test_account_retires_auth_identity_and_allows_new_registration(pg, monkeypatch):
    from contextlib import nullcontext
    from training_plan.api import auth

    monkeypatch.setattr(garmin_push, "sync_lock", lambda _: nullcontext(True))
    old_id, new_id = str(uuid4()), str(uuid4())
    email = "registration@example.invalid"
    with pg() as conn:
        conn.execute("CREATE SCHEMA auth")
        conn.execute("CREATE TABLE auth.users (id UUID PRIMARY KEY, email TEXT UNIQUE)")
        conn.execute("INSERT INTO auth.users VALUES (%s, %s)", [old_id, email])
    try:
        athlete.update_settings(old_id, {"theme": "notte"})
        assert account.delete_account(old_id, email, "ELIMINA")["deleted"]
        with pg() as conn:
            conn.execute("INSERT INTO auth.users VALUES (%s, %s)", [new_id, email])
            assert conn.execute("SELECT id::text FROM auth.users WHERE email = %s", [email]).fetchone() == (new_id,)
        assert account.is_deleted(old_id) and not account.is_deleted(new_id)
        monkeypatch.setattr(auth, "_jwks_client_instance", lambda: SimpleNamespace(
            get_signing_key_from_jwt=lambda _: SimpleNamespace(key="test-signing-key")
        ))
        monkeypatch.setattr(auth.jwt, "decode", lambda token, *a, **k: {"sub": token, "email": email})
        refused = TestClient(app_module.app).get("/body/today", headers={"Authorization": f"Bearer {old_id}"})
        assert refused.status_code == 410 and refused.json()["code"] == "account_deleted"
        assert auth.current_claims(f"Bearer {new_id}")["sub"] == new_id
        with pytest.raises(psycopg.Error):
            athlete.update_settings(old_id, {"theme": "notte"})
        athlete.update_settings(new_id, {"theme": "notte"})
    finally:
        with pg() as conn:
            conn.execute("DROP SCHEMA auth CASCADE")


def test_history_release_cannot_recreate_deleted_lease(pg):
    assert history.claim_sync("u", throttle_s=0, stale_s=3600)
    account.delete_rows("u", email=None, was_admin=False)
    history.release_sync("u")
    assert history.get_progress("u", history.SYNC_TASK) is None


def test_startup_non_owner_of_oauth_and_views(supabase_like):
    app_module._ensure_schema()
    with supabase_like() as conn:
        conn.execute("SET ROLE NONE")
        owner, session = conn.execute("SELECT current_user, session_user").fetchone()
        assert owner == session and owner != "passo_api_test"
        for kind, name in (("TABLE", "strava_oauth_state"), ("VIEW", "ux_screen_load")):
            conn.execute(sql.SQL("ALTER {} {} OWNER TO CURRENT_USER").format(sql.SQL(kind), sql.Identifier(name)))
        conn.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON strava_oauth_state TO passo_api_test")
        conn.execute("GRANT SELECT ON ux_screen_load TO passo_api_test")
    app_module._ensure_schema()


def test_startup_keeps_matching_triggers(pg):
    def triggers():
        with pg() as conn:
            return conn.execute(
                "SELECT oid, tgname FROM pg_trigger WHERE tgrelid = 'activity'::regclass ORDER BY tgname",
            ).fetchall()

    before = triggers()
    programs.ensure_schema()
    assert triggers() == before


def test_boot_does_not_invert_the_activity_writer_lock_order(pg):
    with ThreadPoolExecutor() as pool, pg() as writer, pg() as observer:
        writer.execute("SET LOCAL deadlock_timeout = '100ms'")
        writer.execute("LOCK TABLE activity IN ROW EXCLUSIVE MODE")
        boot = pool.submit(programs.ensure_schema)
        deadline = monotonic() + 2
        while not boot.done() and monotonic() < deadline:
            if observer.execute(
                "SELECT 1 FROM pg_locks WHERE relation = 'activity'::regclass AND NOT granted",
            ).fetchone():
                break
            sleep(0.01)
        writer.execute(
            "INSERT INTO activity (user_id, source, activity_id, day) VALUES ('u', 'garmin', 8, CURRENT_DATE)"
        )
        writer.commit()
        boot.result(timeout=8)


@pytest.mark.parametrize("attempt", range(10))
def test_two_boots_under_concurrent_writes(supabase_like, attempt):
    app_module._ensure_schema()
    ready, stop = Event(), Event()

    def write():
        count = 0
        while not stop.is_set():
            count += 1
            with supabase_like() as conn:
                conn.execute("INSERT INTO activity (user_id, source, activity_id, day) VALUES ('u', 'garmin', %s, CURRENT_DATE)",
                             [count])
                ready.set()
                sleep(0.005)
        return count

    with ThreadPoolExecutor(max_workers=3) as pool:
        writer = pool.submit(write)
        try:
            assert ready.wait(2)
            boots = [pool.submit(app_module._ensure_schema) for _ in range(2)]
            for boot in boots:
                boot.result(timeout=12)
        finally:
            stop.set()
        assert writer.result(timeout=4) > 1


def _pending(pg, day, *, for_date):
    plan_adaptation.ensure_schema()
    db.ensure_plan("u", plan_id="default", name="Corsa")
    saved = plan_store.create_session("u", {**session(), "date": for_date.isoformat()}, origin="ai")
    before = plan_adaptation._content(saved)
    proposal = plan_adaptation.Proposal(
        [], [], [], {"updates": [{"id": saved["id"], "content": {**before, "title": "Facile"}}]},
        {"updates": [{"id": saved["id"], "content": before}]}, "soften",
    )
    return saved, plan_adaptation._record("u", day, proposal, "pending")


def test_valid_pending_yesterday_can_be_undone_today(pg):
    today = date.today()
    saved, row = _pending(pg, today - timedelta(days=1), for_date=today + timedelta(days=1))
    row_id = str(row["id"])
    assert plan_adaptation.accept("u", row_id)["status"] == "applied"
    assert plan_adaptation.current("u", today)["id"] == row["id"]
    assert plan_adaptation.undo("u", row_id, today)["status"] == "undone"
    assert plan_store.list_sessions("u")[0]["title"] == saved["title"]


@pytest.mark.parametrize("reason", ["past", "changed"])
def test_obsolete_soften_is_stale(pg, reason):
    today = date.today()
    saved, row = _pending(pg, today - timedelta(days=2),
                          for_date=today + timedelta(days=-1 if reason == "past" else 1))
    if reason == "changed":
        plan_store.update_session("u", saved["id"], {"title": "Rivista"}, by_user=False)
    assert plan_adaptation.accept("u", str(row["id"]))["status"] == "stale"
    assert plan_store.list_sessions("u")[0]["title"] == ("Rivista" if reason == "changed" else saved["title"])


def test_accept_is_serialized_with_another_accept(pg):
    today = date.today()
    _, row = _pending(pg, today, for_date=today + timedelta(days=1))

    def accept():
        try:
            return plan_adaptation.accept("u", str(row["id"]))["status"]
        except plan_adaptation.AdaptationNotPending:
            return "already answered"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: accept(), range(2)))
    assert sorted(results) == ["already answered", "applied"]


def test_threshold_replan_updates_and_restores_skeleton(pg):
    today = date.today()
    start, end = today + timedelta(days=1), today + timedelta(days=4)
    plan_adaptation.ensure_schema()
    db.ensure_plan("u", plan_id="default", name="Corsa")
    db.save_skeleton("u", {"threshold_hr": 155})
    saved = plan_store.create_session("u", {**session(), "date": start.isoformat()}, origin="ai")
    expected = [start.isoformat(), end.isoformat(), plan_store.snapshot("u", start, end)]
    window = {"plan_id": "default", "start": start.isoformat(), "end": end.isoformat()}
    ops = {"replace": {**window, "sessions": [{**session(), "date": start.isoformat()}], "expected": expected}}
    undo = {"replace": {**window, "sessions": [saved]}}
    event = plan_adaptation.Event("soglia", today, "Soglia aggiornata", "160")
    proposal = plan_adaptation.Proposal([event], [], [], ops, undo, "ai")
    row_id = str(plan_adaptation._record("u", today, proposal, "pending")["id"])
    assert plan_adaptation.accept("u", row_id)["status"] == "applied"
    assert db.get_skeleton("u")["threshold_hr"] == 160
    assert plan_adaptation.undo("u", row_id, today)["status"] == "undone"
    assert db.get_skeleton("u")["threshold_hr"] == 155
    assert plan_store.list_sessions("u")[0]["id"] == saved["id"]


def test_mcp_session_origin_and_primary_goal_mirror(pg):
    garmin_push.ensure_schema()
    db.ensure_plan("u", plan_id="default", name="Corsa")
    goal = programs.create_goal("u", {
        "name": "Dieci", "type": "race", "sports": ["running"],
        "distance_km": 10, "race_date": session(10)["date"],
    })
    proposal = programs.create_draft("u", draft(
        [session()], mode="merge", target_plan_id="default", goal_id=goal["id"],
    ), channel="mcp")
    proposal = programs.validate_draft("u", proposal["id"], proposal["revision"])
    activate(proposal)
    assert programs.get_draft("u", proposal["id"])["channel"] == "mcp"
    assert plan_store.list_sessions("u")[0]["origin"] == "import"
    assert db.current_goal("u", plan_id="default")["name"] == "Dieci"


def test_zero_target_time_is_rejected_by_yaml_parser():
    with pytest.raises(parser.TrainingPlanValidationError):
        parser.parse_plan_text(
            'goal:\n  race_date: "2030-01-01"\n  distance_km: 10\n  target_time: "00:00"\n' + GOAL_SESSIONS
        )


def test_agent_run_excludes_overlap_and_recovers_orphan(pg, monkeypatch):
    agent_store.ensure_schema()
    agent_store.update_settings(enabled=True)
    name = "review-test-agent"
    orphan = agent_store.start_run(name, "crashed")
    entered, finish = Event(), Event()

    def run(_):
        entered.set()
        assert finish.wait(5)
        return {}

    monkeypatch.setattr(runtime, "get", lambda _: runtime.AgentSpec(name, "", "", run))
    with ThreadPoolExecutor() as pool:
        first = pool.submit(runtime.run_agent, name, "cron")
        try:
            assert entered.wait(3)
            other = runtime.run_agent(name, "cron")
        finally:
            finish.set()
        current = first.result(timeout=5)
    with pg() as conn:
        rows = dict(conn.execute("SELECT id, status FROM agent_runs").fetchall())
    assert rows == {orphan: "failed", current: "ok", other: "skipped_running"}


def test_agent_lock_is_released_when_another_process_dies(pg, monkeypatch):
    agent_store.ensure_schema()
    agent_store.update_settings(enabled=True)
    name = "review-test-" + uuid4().hex
    with pg() as conn:
        schema = conn.execute("SELECT current_schema()").fetchone()[0]
    monkeypatch.setenv("DATABASE_URL", os.environ["PASSO_TEST_DATABASE_URL"])
    env = {**os.environ, "PGOPTIONS": f"-c search_path={schema}"}
    child_code = """
import sys
from training_plan.agents import runtime

def run(_):
    sys.stdin.read()
    return {}

runtime.register(runtime.AgentSpec(sys.argv[1], "", "", run))
runtime.run_agent(sys.argv[1], "child")
"""
    child = subprocess.Popen([sys.executable, "-c", child_code, name], stdin=subprocess.PIPE, env=env)
    monkeypatch.setattr(runtime, "get", lambda _: runtime.AgentSpec(name, "", "", lambda _: {}))
    deadline = monotonic() + 10
    try:
        while True:
            runs = agent_store.list_runs()
            if runs:
                active = runs[0]["id"]
                assert runs[0]["status"] == "running"
                break
            assert child.poll() is None and monotonic() < deadline
            sleep(0.02)
        skipped = runtime.run_agent(name, "parent")
    finally:
        if child.poll() is None:
            child.kill()
        child.communicate(timeout=5)
    deadline = monotonic() + 5
    while True:
        with db.advisory_session_lock(f"passo-agent:{name}") as released:
            if released:
                break
        assert monotonic() < deadline
        sleep(0.02)

    recovered = runtime.run_agent(name, "parent")
    assert {row["id"]: row["status"] for row in agent_store.list_runs()} == {
        active: "failed", skipped: "skipped_running", recovered: "ok",
    }


def test_export_preserves_user_text_and_uses_connection_metadata(pg, monkeypatch):
    monkeypatch.delenv("TOKEN_ENCRYPTION_KEY", raising=False)
    note = "state: Lombardia; code: EASY; cookie: biscotto"
    with pg() as conn:
        conn.execute("INSERT INTO user_training_plan (user_id, id, name, yaml_text) VALUES ('u', 'p', 'p', %s)", [note])
        conn.execute("INSERT INTO program_draft (user_id, id, data) VALUES ('u', 'd', %s)", [
            Jsonb({"original_yaml": note, "validation": {"token": "private-review"}}),
        ])
        conn.execute("INSERT INTO garmin_credentials (user_id, blob, needs_reconnect) VALUES ('u', %s, TRUE)", [b"private"])
        conn.execute("INSERT INTO strava_credentials (user_id, blob) VALUES ('u', %s)", [b"private"])
    data = account.export_snapshot("u", None)["data"]
    assert data["user_training_plan"][0]["yaml_text"] == note
    assert data["program_draft"][0]["data"]["original_yaml"] == note
    assert "private" not in repr(data)
    assert data["connections"] == {"garmin": {"connected": False}, "strava": {"connected": True}}


def test_delete_manual_activity_endpoint(monkeypatch):
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    monkeypatch.setattr(history, "delete_manual_activity", lambda user_id, activity_id: True)
    response = TestClient(app_module.app).delete("/activities/manual/42")
    assert response.status_code == 200
    assert response.json() == {"ok": True}
