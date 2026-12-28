import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from psycopg import sql

from training_plan import backfill, db, garmin_push, history, notifications
from training_plan.api import garmin_session
from training_plan.garmin_sync import GarminRateLimitError
from training_plan.strava_sync import StravaRateLimitError

from .test_account_profile_db import pg  # noqa: F401


@pytest.fixture
def cron(monkeypatch):
    attempted, released, pauses = [], [], []
    progress = {}
    monkeypatch.setattr(db, "advisory_session_lock", lambda *a, **k: nullcontext(True), raising=False)
    monkeypatch.setattr(history, "periodic_candidates",
                        lambda: [("busy", True, False), ("a", True, True), ("b", False, True)], raising=False)
    monkeypatch.setattr(history, "claim_sync", lambda user, **kwargs: user != "busy")
    monkeypatch.setattr(history, "release_sync", lambda user, **kwargs: released.append((user, kwargs["task"])))
    monkeypatch.setattr(history, "get_progress", lambda user, task: progress.get((user, task)))
    monkeypatch.setattr(history, "set_progress",
                        lambda user, task, **kw: progress.__setitem__((user, task), kw))
    monkeypatch.setattr(backfill.time, "sleep", pauses.append)
    return attempted, released, pauses


def test_cron_is_serial_skips_busy_users_and_continues_after_error(monkeypatch, cron):
    attempted, released, pauses = cron

    def poll(user, use_garmin, use_strava, *, end):
        attempted.append((user, use_garmin, use_strava))
        if user == "a":
            raise RuntimeError("provider down")
        assert released == [("a", "checkin_sync")]
        return backfill.BackfillReport(activities_written=1)

    monkeypatch.setattr(backfill, "_poll_user", poll, raising=False)
    summary = backfill.poll_recent_runs()
    assert attempted == [("a", True, True), ("b", False, True)]
    assert [user for user, task in released] == ["a", "b"]
    assert summary["errors"] == 1 and summary["activities_written"] == 1
    assert len(pauses) == 1 and pauses[0] > 0


@pytest.mark.parametrize("error", [
    GarminRateLimitError("quota", retry_after_seconds=1800),
    StravaRateLimitError("quota"),
])
def test_provider_429_stops_the_pass_and_persists_backoff(monkeypatch, cron, error):
    attempted, released, _ = cron

    def poll(user, *args, **kwargs):
        attempted.append(user)
        raise error

    monkeypatch.setattr(backfill, "_poll_user", poll, raising=False)
    now = datetime.now(timezone.utc)
    assert backfill.poll_recent_runs(now=now)["rate_limited"] == 1
    assert backfill.poll_recent_runs(now=now + timedelta(minutes=5))["rate_limited"] == 1
    assert attempted == ["a"]
    assert released == [("a", "checkin_sync")]


def test_busy_cron_lock_means_no_provider_or_user_query(monkeypatch, cron):
    monkeypatch.setattr(db, "advisory_session_lock", lambda *a, **k: nullcontext(False), raising=False)
    monkeypatch.setattr(history, "periodic_candidates", lambda: pytest.fail("query while locked"), raising=False)
    assert backfill.poll_recent_runs()["users"] == 0


def test_poll_skips_provider_when_garmin_needs_reconnect_and_imports_strava(monkeypatch):
    calls = []

    def reconnect(*args):
        raise garmin_session.GarminReconnectRequired()

    def strava(user, **kw):
        calls.append((user, kw["runs_only"], kw["streams"]))
        return backfill.BackfillReport(activities_written=1)

    monkeypatch.setattr(garmin_session, "run", reconnect)
    monkeypatch.setattr(backfill, "_strava_half", strava)
    monkeypatch.setattr(history, "resolve_duplicates", lambda *a: None)
    report = backfill._poll_user("u", True, True, end=date.today())
    assert calls == [("u", True, False)] and report.activities_written == 1


def test_strava_reconnect_flag_skips_fetch(monkeypatch, tmp_path):
    monkeypatch.setattr(backfill.user_tokenstore, "materialized_strava_paths",
                        lambda _: nullcontext((tmp_path / "tokens", tmp_path / "shoes")))

    class Strava:
        def __init__(self, **kwargs):
            pass

        def connection_status(self):
            return {"connected": False, "needs_reconnect": True}

        def list_activities(self, *args):
            pytest.fail("request for a revoked Strava connection")

    monkeypatch.setattr(backfill, "StravaSync", Strava)
    monkeypatch.setattr(history, "resolve_duplicates", lambda *a: None)
    assert not backfill._poll_user("u", False, True, end=date.today()).activities_written


def test_periodic_import_writes_only_running_summaries(monkeypatch):
    writes = []
    summary = dict(activity_id=1, date=date.today(), sport="running", title="Run",
                   distance_km=4, duration_min=25, avg_hr=None, max_hr=None, avg_cadence=None,
                   avg_power=None, elevation_gain=None, start_time=None, calories=None, workout_id=None)
    garmin = SimpleNamespace(list_activities=lambda *a: [
        SimpleNamespace(**summary), SimpleNamespace(**(summary | {"activity_id": 2, "sport": "cycling"})),
    ])
    strava = SimpleNamespace(list_activities=lambda *a: [
        {"id": 1, "sport_type": "Run", "start_date": "2026-12-26T14:30:00Z"},
        {"id": 2, "sport_type": "Ride", "start_date": "2026-12-26T14:30:00Z"},
    ])
    monkeypatch.setattr(history, "save_activity", lambda user, source, key, *a: writes.append((source, key)))
    monkeypatch.setattr(history, "set_progress", lambda *a, **kw: None)
    backfill.backfill_garmin_activities("u", days=1, sync=garmin, runs_only=True)
    backfill.backfill_activities("u", days=1, strava=strava, runs_only=True)
    assert writes == [("garmin", 1), ("strava", 1)]


def test_shared_history_lease_with_independent_throttles(pg):
    assert history.claim_sync("u", throttle_s=1800, stale_s=10800)
    assert not history.claim_sync("u", throttle_s=1800, stale_s=10800, task=history.PERIODIC_SYNC_TASK)
    history.release_sync("u")
    assert history.claim_sync("u", throttle_s=1800, stale_s=10800, task=history.PERIODIC_SYNC_TASK)
    assert not history.claim_sync("u", throttle_s=0, stale_s=10800)
    assert history.claim_sync("v", throttle_s=1800, stale_s=10800)
    history.release_sync("u", task=history.PERIODIC_SYNC_TASK)
    assert not history.claim_sync("u", throttle_s=1800, stale_s=10800, task=history.PERIODIC_SYNC_TASK)


def test_concurrent_history_jobs_claim_only_one_lease(pg):
    def claim(task):
        return history.claim_sync("u", throttle_s=1800, stale_s=10800, task=task)

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(claim, (history.SYNC_TASK, history.PERIODIC_SYNC_TASK))) == [False, True]


def test_periodic_lease_recovery_keeps_its_throttle_and_the_full_lease(pg):
    options = dict(task=history.PERIODIC_SYNC_TASK, throttle_s=1800, stale_s=1200, other_stale_s=10800)
    history.set_progress("u", history.PERIODIC_SYNC_TASK, cursor="idle")
    history.set_progress("v", history.SYNC_TASK, cursor="running")
    history.set_progress("w", history.PERIODIC_SYNC_TASK, cursor="running")
    with pg() as conn:
        conn.execute("UPDATE backfill_progress SET updated_at = now() - INTERVAL '25 minutes'")
    assert not history.claim_sync("u", **options)
    assert not history.claim_sync("v", **options)
    assert history.claim_sync("w", **options)


def test_periodic_candidates_exclude_revoked_garmin_even_with_strava(pg):
    with pg() as conn:
        conn.execute("INSERT INTO garmin_credentials(user_id, blob, needs_reconnect) VALUES "
                     "('revoked', %s, TRUE), ('both', %s, TRUE), ('watch', %s, FALSE)", [b"x"] * 3)
        conn.execute("INSERT INTO strava_credentials(user_id, blob) VALUES ('both', %s)", [b"x"])
    assert history.periodic_candidates() == [("both", False, True), ("watch", True, False)]


def test_repeated_activity_upsert_preserves_acquisition_time(pg):
    day = date.today()
    original = datetime.now(timezone.utc) - timedelta(hours=5)
    history.save_activity("u", "strava", 1, day, {"sport": "Run", "title": "Corsa"})
    with pg() as conn:
        conn.execute("UPDATE activity SET fetched_at = %s", [original])
    history.save_activity("u", "strava", 1, day, {"sport": "Run", "title": "Corsa"})
    with pg() as conn:
        assert conn.execute("SELECT fetched_at FROM activity").fetchall() == [(original,)]
    history.save_activity("u", "strava", 1, day, {"sport": "Run", "title": "Nuovo titolo"})
    with pg() as conn:
        [(fetched, title)] = conn.execute("SELECT fetched_at, title FROM activity").fetchall()
    assert fetched > original and title == "Nuovo titolo"


def test_session_lock_is_exclusive_in_postgres(pg, monkeypatch):
    monkeypatch.setenv("PASSO_GARMIN_LOCK_DATABASE_URL", os.environ["PASSO_TEST_DATABASE_URL"])
    user = uuid4().hex
    with pytest.raises(ValueError):
        with garmin_push.sync_lock(user) as lock:
            assert lock
            with garmin_push.sync_lock(user) as lock_again:
                assert not lock_again
            raise ValueError("holder failed")
    with garmin_push.sync_lock(user) as lock:
        assert lock


def test_rls_enabled_and_roles_revoked_on_owned_tables(pg):
    garmin_push.ensure_schema()
    notifications.ensure_schema()
    history_tables = ["wellness_day", "activity", "activity_stream", "athlete_profile", "backfill_progress"]
    tables = ["food_entry", "food_confirmation", "user_plan", "user_training_plan", "user_goal",
              "narrative_cache", "garmin_link", "push_subscription", "notification_log", *history_tables]
    with pg() as conn:
        roles = conn.execute("SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')").fetchall()
        names = sql.SQL(", ").join(map(sql.Identifier, tables))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE, DELETE ON {} TO PUBLIC").format(names))
        for (role,) in roles:
            conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE, DELETE ON {} TO {}").format(
                names, sql.Identifier(role),
            ))
    db.ensure_schema()
    garmin_push.ensure_schema()
    history.ensure_schema()
    notifications.ensure_schema()
    with pg() as conn:
        assert conn.execute(
            "SELECT count(*) FROM pg_class WHERE relnamespace = current_schema()::regnamespace "
            "AND relname = ANY(%s) AND relrowsecurity", [tables]
        ).fetchone() == (len(tables),)
        assert not conn.execute(
            "SELECT t.relname, role.rolname FROM pg_class t CROSS JOIN pg_roles role "
            "WHERE t.relnamespace = current_schema()::regnamespace AND t.relname = ANY(%s) "
            "AND role.rolname IN ('anon', 'authenticated') "
            "AND has_table_privilege(role.oid, t.oid, 'SELECT, INSERT, UPDATE, DELETE')", [tables]
        ).fetchall()
        assert not conn.execute(
            "SELECT t.relname FROM pg_class t, LATERAL aclexplode(t.relacl) acl "
            "WHERE t.relnamespace = current_schema()::regnamespace AND t.relname = ANY(%s) AND acl.grantee = 0",
            [tables],
        ).fetchall()
