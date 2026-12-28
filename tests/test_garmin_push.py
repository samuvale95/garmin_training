"""The plan -> Garmin reconcile, against an in-memory Garmin and an in-memory link table."""

from contextlib import contextmanager
from dataclasses import replace
from datetime import date
from threading import Event

import pytest
import requests
from garminconnect import GarminConnectConnectionError
from urllib3.exceptions import MaxRetryError, NewConnectionError

from training_plan import garmin_push
from training_plan.api import jobs
from training_plan.garmin_sync import GarminRateLimitError, GarminSync, ScheduledWorkout
from training_plan.models import RepeatBlock, ShortVariant, Step, TrainingSession, sport_from_garmin_key

TODAY = date(2026, 11, 2)


def _not_found():
    response = requests.Response()
    response.status_code = 404
    return requests.HTTPError(response=response)


class FakeClient:
    def __init__(self):
        self.workouts = {}  # workout_id -> payload
        self.schedule = {}  # scheduled_id -> (workout_id, date)
        self.next_id = 100
        self.fail_schedule = False
        self.rate_limit = False
        self.upload_timeout = False
        self.schedule_timeout = False
        self.uploads = 0

    def upload_workout(self, payload):
        if self.rate_limit:
            raise GarminRateLimitError("429", retry_after_seconds=60)
        self.next_id += 1
        self.workouts[self.next_id] = payload
        self.uploads += 1
        if self.upload_timeout:
            self.upload_timeout = False
            raise TimeoutError("lost upload response")
        return {"workoutId": self.next_id}

    def schedule_workout(self, workout_id, day):
        if self.fail_schedule:
            raise RuntimeError("schedule failed")
        self.next_id += 1
        self.schedule[self.next_id] = (workout_id, day)
        if self.schedule_timeout:
            self.schedule_timeout = False
            raise TimeoutError("lost schedule response")
        return {"workoutScheduleId": self.next_id}

    def unschedule_workout(self, scheduled_id):
        if scheduled_id not in self.schedule:
            raise _not_found()
        del self.schedule[scheduled_id]

    def delete_workout(self, workout_id):
        if workout_id not in self.workouts:
            raise _not_found()
        del self.workouts[workout_id]
        self.schedule = {k: v for k, v in self.schedule.items() if v[0] != workout_id}

    def get_workouts(self, start, count):
        return [{"workoutId": i, **payload} for i, payload in list(self.workouts.items())[start:start + count]]

    def get_workout_by_id(self, workout_id):
        if workout_id not in self.workouts:
            raise _not_found()
        return self.workouts[workout_id]

    def update_workout(self, workout_id, payload):
        self.workouts[workout_id] = payload

    def calendar(self):
        return sorted((day, self.workouts[w]["workoutName"]) for w, day in self.schedule.values())


class FakeSync(GarminSync):
    def __init__(self):
        self._client = FakeClient()

    @property
    def client(self):
        return self._client

    def list_scheduled_workouts(self, start, end):
        return [
            ScheduledWorkout(scheduled_workout_id=sid, workout_id=w, date=date.fromisoformat(d), sport="running",
                             title=self.client.workouts[w]["workoutName"])
            for sid, (w, d) in self.client.schedule.items() if start <= date.fromisoformat(d) <= end
        ]


@pytest.fixture
def world(monkeypatch):
    plan: dict[str, TrainingSession] = {}
    links: dict[str, dict] = {}
    monkeypatch.setattr(garmin_push, "_today", lambda: TODAY)
    monkeypatch.setattr(garmin_push, "WRITE_PAUSE_S", 0)
    monkeypatch.setattr(garmin_push, "garmin_readonly", lambda: False)

    def wanted(user_id, today, *, session_id=None, since=None, broken=None):
        start, end = garmin_push._window(today)
        return {key: garmin_push.effective(session) for key, session in plan.items()
                if (session_id is None or key == session_id)
                and (since or start) <= session.date <= end}

    monkeypatch.setattr(garmin_push, "wanted_sessions", wanted)
    monkeypatch.setattr(garmin_push, "_links", lambda user_id: {k: dict(v) for k, v in links.items()})

    def save(user_id, sid, **fields):
        links.setdefault(sid, {"attempts": 0}).update(fields)

    monkeypatch.setattr(garmin_push, "_save_link", save)
    monkeypatch.setattr(garmin_push, "_drop_link", lambda user_id, sid: links.pop(sid, None))
    monkeypatch.setattr(garmin_push, "_fresh_link", lambda user_id, sid: dict(links.get(sid, {})))
    memory_moves(monkeypatch)
    return plan, links, FakeSync()


def memory_moves(monkeypatch):
    """The half-done moves no link follows, without PostgreSQL."""
    moves: dict[int, dict] = {}
    monkeypatch.setattr(garmin_push, "_direct_move", lambda user_id, key: dict(moves.get(key, {})))
    monkeypatch.setattr(garmin_push, "_save_direct_move",
                        lambda user_id, key, **fields: moves.setdefault(key, {"scheduled_id": key}).update(fields))
    monkeypatch.setattr(garmin_push, "_drop_direct_move", lambda user_id, key: moves.pop(key, None))


def _session(day, title="Corsa facile", **kw):
    return TrainingSession(date=date(2026, 11, day), sport="running", title=title, **kw)


def run(sync):
    return garmin_push.reconcile("u", sync, today=TODAY)


def test_an_edit_reaches_garmin_without_any_sync_screen(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    report = run(sync)
    assert report.pushed == 1 and sync.client.calendar() == [("2026-11-03", "Corsa facile")]
    assert links["a"]["status"] == "ok"
    # Nothing changed: nothing to do.
    assert run(sync).pushed == 0


def test_readonly_changes_neither_garmin_nor_links(world, monkeypatch):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    recorded = {key: dict(row) for key, row in links.items()}
    plan["b"] = _session(4)
    del plan["a"]
    monkeypatch.setattr(garmin_push, "garmin_readonly", lambda: True)
    assert run(sync).stopped_early == "read_only"
    assert links == recorded
    assert sync.client.calendar() == [("2026-11-03", "Corsa facile")]


@pytest.mark.parametrize("removed", [True, False])
@pytest.mark.parametrize("rate_limited", [True, False])
def test_reactivated_session_restores_schedule_after_partial_removal(world, monkeypatch, removed, rate_limited):
    plan, links, sync = world
    original = _session(3)
    plan["a"] = original
    run(sync)
    if removed:
        del plan["a"]
    else:
        plan["a"] = _session(3, title="Corsa modificata")
    delete = sync.client.delete_workout

    def fail_delete(_workout_id):
        if rate_limited:
            raise GarminRateLimitError("429", retry_after_seconds=60)
        raise RuntimeError("offline")

    monkeypatch.setattr(sync.client, "delete_workout", fail_delete)
    run(sync)
    expected = [] if removed else [("2026-11-03", "Corsa modificata")]
    assert sync.client.calendar() == expected
    plan["a"] = original
    monkeypatch.setattr(sync.client, "delete_workout", delete)
    assert run(sync).pushed == 1
    assert sync.client.calendar() == [("2026-11-03", "Corsa facile")]
    assert links["a"]["status"] == "ok"


def test_status_includes_failed_removal_and_global_start_error(monkeypatch):
    class Cursor:
        def __init__(self):
            self.rows = []

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def execute(self, query, params):
            self.rows = [] if "FROM plan_session ps" in query else [{
                "session_id": "removed", "garmin_date": TODAY, "plan_id": None,
                "title": None, "status": "failed", "error": "rimozione: offline",
            }]

        def fetchall(self):
            return self.rows

    class Connection:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def cursor(self, **kwargs):
            return Cursor()

    monkeypatch.setattr(garmin_push.db, "connect", Connection)
    garmin_push.record_run_error("u", "Garmin non collegato")
    try:
        state = garmin_push.status("u", TODAY)
        assert state["run_error"] == "Garmin non collegato"
        assert state["counts"]["failed"] == 1
        assert state["sessions"][0]["removing"] is True
        assert state["sessions"][0]["error"] == "rimozione: offline"
    finally:
        garmin_push._run_errors.pop("u", None)


def test_a_moved_session_leaves_its_old_day(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    plan["a"] = _session(5)
    run(sync)
    assert sync.client.calendar() == [("2026-11-05", "Corsa facile")]


@pytest.mark.parametrize("failure", ["fail_schedule", "schedule_timeout", "fail_unschedule"])
@pytest.mark.parametrize("title", ["Corsa facile", "Corsa modificata"])
def test_moved_session_keeps_old_date_until_scheduled_and_retries(world, monkeypatch, failure, title):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    old = dict(links["a"])
    unschedule = sync.client.unschedule_workout
    if failure == "fail_unschedule":
        def fail_unschedule(_):
            raise RuntimeError("offline")
        monkeypatch.setattr(sync.client, "unschedule_workout", fail_unschedule)
    else:
        setattr(sync.client, failure, True)
    plan["a"] = _session(5, title=title)
    assert run(sync).failed == 1
    assert ("2026-11-03", "Corsa facile") in sync.client.calendar()
    for key in ("garmin_date", "scheduled_id", "workout_id", "managed_token"):
        assert old[key] == links["a"][key]
    if title == "Corsa facile":
        assert links["a"]["pushed_hash"] is None and links["a"]["move_date"] == date(2026, 11, 5)
    else:
        assert links["a"]["pushed_hash"] == old["pushed_hash"]
        assert links["a"]["replacement"]["garmin_date"] == "2026-11-05"
    monkeypatch.setattr(sync.client, "unschedule_workout", unschedule)
    setattr(sync.client, failure, False)
    assert run(sync).pushed == 1
    assert run(sync).pushed == 0
    assert sync.client.calendar() == [("2026-11-05", title)]
    assert sync.client.uploads == (1 if title == "Corsa facile" else 2)


def test_push_job_keeps_calendar_cache_when_new_date_fails(world, monkeypatch):
    plan, _, sync = world
    plan["a"] = _session(3)
    run(sync)
    plan["a"] = _session(5)
    sync.client.fail_schedule = True
    monkeypatch.setattr(garmin_push, "_today", lambda: TODAY)
    monkeypatch.setattr(jobs.garmin_session, "run", lambda _, work: work(sync))
    invalidations = []
    monkeypatch.setattr(jobs, "invalidate_calendar", invalidations.append)
    store = jobs.SyncJobStore()
    job = jobs.SyncJob(job_id="cache-test", user_id="u")
    store._reconcile(job)
    assert invalidations == []
    sync.client.fail_schedule = False
    store._reconcile(job)
    assert invalidations == ["u"]


def test_a_renamed_session_is_not_duplicated(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    plan["a"] = _session(3, title="Lungo lento")
    run(sync)
    assert sync.client.calendar() == [("2026-11-03", "Lungo lento")]


def test_a_deleted_session_leaves_the_watch(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    del plan["a"]
    report = run(sync)
    assert report.deleted == 1 and sync.client.calendar() == [] and "a" not in links


def test_the_short_variant_is_what_gets_uploaded(world):
    plan, links, sync = world
    plan["a"] = _session(3, short_variant=ShortVariant(title="Corsa corta", steps=[]), is_short_active=True)
    run(sync)
    assert sync.client.calendar() == [("2026-11-03", "Corsa corta")]


@pytest.mark.parametrize("failure", ["fail_schedule", "upload_timeout", "schedule_timeout"])
def test_retry_verifies_remote_outcome_without_duplicate_upload_or_schedule(world, failure):
    plan, links, sync = world
    plan["a"] = _session(3)
    setattr(sync.client, failure, True)
    assert run(sync).failed == 1
    assert links["a"]["status"] == "failed"
    setattr(sync.client, failure, False)
    assert run(sync).pushed == 1
    assert sync.client.uploads == 1
    assert len(sync.client.schedule) == 1
    assert links["a"]["status"] == "ok"


def test_rate_limit_stops_following_operations(world):
    plan, links, sync = world
    plan.update(a=_session(3), b=_session(4))
    sync.client.rate_limit = True
    assert run(sync).stopped_early == "rate_limited"
    assert links["a"]["status"] == "pending" and "b" not in links


def test_identical_external_workout_is_adopted_without_granting_delete_rights(world):
    plan, links, sync = world
    session = _session(3)
    external = sync.client.upload_workout(sync.build_workout_payload(session))["workoutId"]
    sync.client.schedule_workout(external, session.date.isoformat())
    plan["a"] = session
    report = run(sync)
    assert report.adopted == 1 and report.pushed == 0
    assert links["a"]["workout_id"] == external
    del plan["a"]
    assert run(sync).deleted == 0
    assert external in sync.client.workouts and sync.client.calendar() == [(session.date.isoformat(), session.title)]


@pytest.mark.parametrize("duplicate", [True, False])
def test_external_workouts_with_ambiguous_identity_or_different_content_stay_untouched(world, duplicate):
    plan, links, sync = world
    session = _session(3, steps=[Step("interval", "time", 30)])
    foreign = session if duplicate else _session(3, steps=[Step("interval", "time", 40)])
    for _ in range(2 if duplicate else 1):
        external = sync.client.upload_workout(sync.build_workout_payload(foreign))["workoutId"]
        sync.client.schedule_workout(external, foreign.date.isoformat())
    before = dict(sync.client.schedule)
    plan["a"] = session
    report = run(sync)
    assert report.adopted == report.pushed == report.deleted == 0
    assert report.failed == 1 and sync.client.schedule == before
    assert garmin_push.preview("u", sync, today=TODAY).to_remove == []


def test_reconcile_only_deletes_workout_after_verifying_ownership_marker(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    workout_id = links["a"]["workout_id"]
    sync.client.workouts[workout_id]["description"] = "Una descrizione esterna"
    del plan["a"]
    assert run(sync).deleted == 0
    assert workout_id in sync.client.workouts


def test_reconcile_retries_a_failed_ownership_read_before_removing_the_workout(world, monkeypatch):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    workload = links["a"]["workout_id"]
    before = dict(sync.client.schedule)
    del plan["a"]

    def offline(_):
        raise requests.ConnectionError("Garmin offline")

    with monkeypatch.context() as patch:
        patch.setattr(sync.client, "get_workout_by_id", offline)
        assert run(sync).failed == 1
        assert links["a"]["status"] == "failed"
        assert workload in sync.client.workouts
        assert sync.client.schedule == before

    assert run(sync).deleted == 1
    assert workload not in sync.client.workouts


def test_historical_remote_workout_survives_local_deletion(world):
    plan, links, sync = world
    plan["a"] = _session(1)
    run(sync)
    del plan["a"]
    assert garmin_push.reconcile("u", sync, today=date(2026, 11, 5)).deleted == 0
    assert sync.client.calendar() == [("2026-11-01", "Corsa facile")]


def test_preview_is_readonly_and_uses_effective_session(world):
    plan, links, sync = world
    plan["a"] = _session(3, short_variant=ShortVariant("Breve", None, []), is_short_active=True)
    diff = garmin_push.preview("u", sync, today=TODAY, check_content=True)
    assert [s.title for s in diff.to_create] == ["Breve"]
    assert links == sync.client.workouts == {}


def test_jobs_share_local_start_and_cancel_only_between_operations(world, monkeypatch):
    plan, links, sync = world
    plan.update(a=_session(3), b=_session(4))
    monkeypatch.setattr(garmin_push, "_today", lambda: TODAY)
    monkeypatch.setattr(jobs, "garmin_readonly", lambda: False)
    monkeypatch.setattr(jobs, "require_connection", lambda _: None)
    monkeypatch.setattr(jobs, "invalidate_calendar", lambda _: None)
    monkeypatch.setattr(jobs.garmin_session, "run", lambda user, work: work(sync))

    @contextmanager
    def lock(_user):
        yield True

    monkeypatch.setattr(garmin_push, "sync_lock", lock)
    started, release = Event(), Event()
    upload = sync.client.upload_workout

    def gated(payload):
        started.set()
        assert release.wait(3)
        return upload(payload)

    monkeypatch.setattr(sync.client, "upload_workout", gated)
    store = jobs.SyncJobStore()
    job_id = store.start("u")
    try:
        assert started.wait(3)
        assert store.start("u") == job_id
        assert store.get("another", job_id) is None
        assert not store.request_cancel("another", job_id)
        assert store.request_cancel("u", job_id)
    finally:
        release.set()
    for _ in range(300):
        job = store.get("u", job_id)
        if job.status != "running":
            break
        Event().wait(0.01)
    assert job.status == "cancelled" and job.completed == 1
    assert sync.client.calendar() == [("2026-11-03", "Corsa facile")]


def test_explicit_sync_reports_busy_when_other_process_owns_lock(monkeypatch):
    monkeypatch.setattr(jobs, "garmin_readonly", lambda: False)
    monkeypatch.setattr(jobs, "require_connection", lambda _: None)

    @contextmanager
    def lock(_user):
        yield False

    monkeypatch.setattr(garmin_push, "sync_lock", lock)
    with pytest.raises(jobs.SyncUnavailable) as error:
        jobs.SyncJobStore().start("u")
    assert (error.value.status, error.value.category) == (409, "sync_running")


def test_status_retry_is_limited_per_user(monkeypatch):
    store = jobs.SyncJobStore()
    now = [1000.0]
    starts = []
    monkeypatch.setattr(jobs.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(store, "start", lambda user, *, automatic: starts.append((user, automatic)) or "job")
    assert store.retry("u") and store.retry("v")
    now[0] += 299
    assert not store.retry("u")
    now[0] += 1
    assert store.retry("u")
    assert starts == [("u", True), ("v", True), ("u", True)]


def test_replacing_an_upload_that_never_attempted_scheduling_keeps_the_users_entry(world):
    plan, links, sync = world
    original = _session(3)
    plan["a"] = original
    sync.client.upload_timeout = True
    assert run(sync).failed == 1
    old_id = next(iter(sync.client.workouts))
    assert links["a"].get("workout_id") is None
    sync.client.schedule_workout(old_id, original.date.isoformat())
    plan["a"] = _session(3, steps=[Step("interval", "time", 30)])
    report = run(sync)
    assert report.pushed == 1 and report.failed == 0
    assert old_id in sync.client.workouts
    assert sync.client.calendar() == [(original.date.isoformat(), original.title)] * 2


def test_provider_rate_limit_without_http_response_stops_reconcile(world, monkeypatch):
    from garminconnect import GarminConnectTooManyRequestsError

    plan, links, sync = world
    plan.update(a=_session(3), b=_session(4))

    def limit(_):
        raise GarminConnectTooManyRequestsError("quota exceeded")

    monkeypatch.setattr(sync.client, "upload_workout", limit)
    assert run(sync).stopped_early == "rate_limited"
    assert "b" not in links


def test_confirmed_unauthorized_during_write_reaches_session_handler(world, monkeypatch):
    from requests import HTTPError, Response

    plan, links, sync = world
    plan.update(a=_session(3), b=_session(4))

    def refused(_):
        response = Response()
        response.status_code = 401
        raise HTTPError(response=response)

    monkeypatch.setattr(sync.client, "upload_workout", refused)
    with pytest.raises(HTTPError):
        run(sync)
    assert "b" not in links


# ---- partially applied moves ---------------------------------------------------------------------


class Crash(BaseException):
    """The process dies: nothing after the failing call runs."""


def _http_error(status):
    """The shape `garminconnect` gives an HTTP answer: its own error carrying the response."""
    response = requests.Response()
    response.status_code = status
    error = GarminConnectConnectionError(f"API Error {status}")
    error.response = response
    return error


def _fault(sync, method, kind):
    """Make `method` fail the given way; returns the function that restores it."""
    original = getattr(sync.client, method)

    def failing(*args, **kwargs):
        if kind in ("lost", "crash_after"):
            original(*args, **kwargs)
        if kind == "401":
            response = requests.Response()
            response.status_code = 401
            raise requests.HTTPError(response=response)
        if kind == "429":
            raise GarminRateLimitError("429", retry_after_seconds=60)
        if kind.isdigit():
            raise _http_error(int(kind))
        if kind == "refused":  # as `requests` reports a connection that was never opened
            raise requests.ConnectionError(MaxRetryError(None, "/", NewConnectionError(None, "refused")))
        if kind == "net":
            raise requests.ConnectionError("offline")
        if kind == "lost":
            raise TimeoutError("lost response")
        raise Crash()

    setattr(sync.client, method, failing)
    return lambda: setattr(sync.client, method, original)


def _interrupted(sync, today=TODAY):
    try:
        return garmin_push.reconcile("u", sync, today=today)
    except (Crash, requests.HTTPError, GarminConnectConnectionError):
        return None


def _days(sync):
    return sorted(int(day[-2:]) for day, _ in sync.client.calendar())


def _partial_move(world, method="unschedule_workout", kind="net", *, old=3, new=5):
    """Session pushed on `old`, moved to `new`, and the move interrupted."""
    plan, links, sync = world
    plan["a"] = _session(old)
    run(sync)
    plan["a"] = _session(new)
    restore = _fault(sync, method, kind)
    _interrupted(sync)
    restore()


INTERRUPTIONS = [
    ("unschedule_workout", "401"), ("unschedule_workout", "429"), ("unschedule_workout", "net"),
    ("unschedule_workout", "crash"), ("unschedule_workout", "crash_after"),
    ("schedule_workout", "401"), ("schedule_workout", "429"), ("schedule_workout", "net"),
    ("schedule_workout", "lost"), ("schedule_workout", "crash"), ("schedule_workout", "crash_after"),
]


@pytest.mark.parametrize(("method", "kind"), INTERRUPTIONS)
@pytest.mark.parametrize("then", [3, 5, 7])
def test_interrupted_move_converges_wherever_the_session_goes_next(world, method, kind, then):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    plan["a"] = _session(5)
    restore = _fault(sync, method, kind)
    _interrupted(sync)
    restore()
    assert _days(sync), "a failure never leaves the workout without a date"
    plan["a"] = _session(then)
    run(sync)
    assert sync.client.calendar() == [(f"2026-11-{then:02d}", "Corsa facile")]
    assert links["a"]["status"] == "ok" and links["a"]["move_date"] is None
    assert links["a"]["garmin_date"] == date(2026, 11, then)
    assert sync.client.uploads == 1
    assert run(sync).pushed == 0


@pytest.mark.parametrize(("method", "kind"), INTERRUPTIONS)
def test_the_move_in_progress_is_recorded_before_garmin_is_written(world, method, kind):
    plan, links, sync = world
    _partial_move(world, method, kind)
    assert links["a"]["status"] != "ok" and links["a"]["pushed_hash"] is None
    assert links["a"]["garmin_date"] == date(2026, 11, 3) and links["a"]["move_date"] == date(2026, 11, 5)


def test_a_failed_check_does_not_rebuild_an_unchanged_workout(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    workout_id = links["a"]["workout_id"]
    plan["a"] = _session(5)
    restore = _fault(sync, "get_workout_by_id", "net")
    assert run(sync).failed == 1
    restore()
    plan["a"] = _session(3)  # back to what Garmin already has
    before = dict(sync.client.schedule)
    run(sync)
    assert sync.client.schedule == before and links["a"]["workout_id"] == workout_id
    assert links["a"]["status"] == "ok" and sync.client.uploads == 1


def test_repeated_moves_with_failing_removals_never_lose_track_of_an_entry(world):
    plan, links, sync = world
    _partial_move(world)
    restore = _fault(sync, "unschedule_workout", "net")
    for day in (7, 9, 3, 11, 13):
        plan["a"] = _session(day)
        run(sync)
        recorded = {links["a"]["garmin_date"].day, links["a"]["move_date"].day}
        assert 1 <= len(_days(sync)) <= 2 and set(_days(sync)) <= recorded
    restore()
    run(sync)
    assert _days(sync) == [13] and sync.client.uploads == 1
    assert links["a"]["status"] == "ok" and links["a"]["move_date"] is None


@pytest.mark.parametrize("today", [date(2026, 11, 5), date(2026, 11, 9)])
@pytest.mark.parametrize(("method", "kind"), [("unschedule_workout", "net"), ("schedule_workout", "crash")])
def test_move_in_progress_is_completed_after_its_dates_leave_the_window(world, today, method, kind):
    plan, links, sync = world
    _partial_move(world, method, kind)
    garmin_push.reconcile("u", sync, today=today)
    assert _days(sync) == [5] and sync.client.uploads == 1
    assert links["a"]["status"] == "ok" and links["a"]["move_date"] is None


def test_failed_cleanup_of_a_past_date_keeps_the_link(world):
    plan, links, sync = world
    _partial_move(world)
    later = date(2026, 11, 9)
    restore = _fault(sync, "unschedule_workout", "net")
    assert garmin_push.reconcile("u", sync, today=later).failed == 1
    del plan["a"]
    assert garmin_push.reconcile("u", sync, today=later).failed == 1
    assert "a" in links and _days(sync) == [3, 5]
    restore()
    assert garmin_push.reconcile("u", sync, today=later).deleted == 1
    assert _days(sync) == [] and links == {} and sync.client.workouts == {}


@pytest.mark.parametrize(("method", "kind"), INTERRUPTIONS)
def test_removing_a_session_during_a_move_removes_every_entry(world, method, kind):
    plan, links, sync = world
    _partial_move(world, method, kind)
    del plan["a"]
    run(sync)
    assert _days(sync) == [] and links == {} and sync.client.workouts == {}


@pytest.mark.parametrize(("method", "kind"), [("unschedule_workout", "429"), ("delete_workout", "net")])
def test_interrupted_removal_during_a_move_finishes_or_is_undone(world, method, kind):
    plan, links, sync = world
    _partial_move(world)
    del plan["a"]
    restore = _fault(sync, method, kind)
    run(sync)
    restore()
    plan["a"] = _session(7)
    run(sync)
    assert _days(sync) == [7]
    del plan["a"]
    run(sync)
    assert _days(sync) == [] and links == {} and sync.client.workouts == {}


def test_entries_the_user_added_on_other_days_are_never_touched(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    workout_id = links["a"]["workout_id"]
    copy = sync.client.schedule_workout(workout_id, "2026-11-20")["workoutScheduleId"]
    plan["a"] = _session(5)
    restore = _fault(sync, "unschedule_workout", "net")
    run(sync)
    restore()
    plan["a"] = _session(7)
    run(sync)
    assert _days(sync) == [7, 20] and links["a"]["status"] == "ok"
    del plan["a"]
    run(sync)
    # Deleting the library workout would take the user's entry with it.
    assert sync.client.schedule == {copy: (workout_id, "2026-11-20")} and workout_id in sync.client.workouts
    assert links == {}


# ---- sport values written by earlier releases, and one broken session ---------------------------


@pytest.mark.parametrize("stored,sport,garmin_key", [
    ("strength", "strength_training", "strength_training"),
    ("WeightTraining", "strength_training", "strength_training"),
    ("workout", "strength_training", "strength_training"),
    ("run", "running", "running"),
    ("Run", "running", "running"),
    ("bike", "cycling", "cycling"),
    ("swim", "swimming", "swimming"),
    ("street_workout", "calisthenics", "strength_training"),
    ("yoga", "other", "other"),
    ("", "other", "other"),
])
def test_a_stored_sport_outside_the_list_is_sent_as_the_right_one(world, stored, sport, garmin_key):
    assert sport_from_garmin_key(stored) == sport
    plan, links, sync = world
    plan["a"] = garmin_push._session_model({"date": date(2026, 11, 3), "sport": stored, "title": "Seduta"})
    assert plan["a"].sport == sport
    assert run(sync).pushed == 1
    assert sync.client.workouts[links["a"]["workout_id"]]["sportType"]["sportTypeKey"] == garmin_key


def test_matching_reads_garmin_sport_keys(world):
    plan, links, sync = world
    session = TrainingSession(date=date(2026, 11, 3), sport="strength_training", title="Forza")
    external = sync.client.upload_workout(sync.build_workout_payload(session))["workoutId"]
    sync.client.schedule_workout(external, session.date.isoformat())
    listed = sync.list_scheduled_workouts
    sync.list_scheduled_workouts = lambda *a: [replace(w, sport="fitness_equipment") for w in listed(*a)]
    plan["a"] = session
    assert run(sync).adopted == 1 and links["a"]["workout_id"] == external


@pytest.mark.parametrize("steps,named", [
    ([Step("interval", "time", 0)], "una fase di durata zero"),
    ([RepeatBlock(1, [Step("interval", "time", 5)])], "un blocco da una sola ripetizione"),
], ids=["zero duration", "one repetition"])
def test_a_refused_out_of_limit_session_fails_alone_and_says_why(world, monkeypatch, steps, named):
    plan, links, sync = world
    plan["old"] = _session(3, title="Vecchia", steps=steps)
    plan["new"] = _session(4, title="Nuova", steps=[Step("interval", "time", 30)])
    upload = sync.client.upload_workout

    def refuse(payload):
        if payload["workoutName"] == "Vecchia":
            raise requests.HTTPError("400 Bad Request")
        return upload(payload)

    monkeypatch.setattr(sync.client, "upload_workout", refuse)
    report = run(sync)
    assert (report.pushed, report.failed) == (1, 1)
    assert sync.client.calendar() == [("2026-11-04", "Nuova")]
    assert links["new"]["status"] == "ok" and links["old"]["status"] == "failed"
    assert named in links["old"]["error"] and "«Vecchia»" in links["old"]["error"]
