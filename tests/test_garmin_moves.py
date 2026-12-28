"""Moves that fail half way: random sequences, the direct routes, and the PostgreSQL link row."""

import os
import random
from contextlib import contextmanager, nullcontext
from dataclasses import replace
from datetime import date, timedelta
from uuid import uuid4

import psycopg
import pytest
import requests
from garminconnect import GarminConnectConnectionError
from fastapi import FastAPI
from fastapi.testclient import TestClient
from psycopg.conninfo import conninfo_to_dict

from training_plan import db, garmin_push, garmin_sync, history, plan_store, programs, service
from training_plan.api import garmin_session, routes_garmin
from training_plan.garmin_sync import ChangedSession, GarminRateLimitError, ScheduledWorkout, workout_fingerprint
from training_plan.models import Step

from .test_garmin_push import TODAY, Crash, _days, _fault, _interrupted, _partial_move, _session, run, world  # noqa: F401


@pytest.fixture
def writable(monkeypatch):
    monkeypatch.setattr(garmin_sync, "garmin_readonly", lambda: False)
    monkeypatch.setattr(routes_garmin, "garmin_readonly", lambda: False)


def _entry(sync, day, workout_id):
    return next(w for w in sync.list_scheduled_workouts(date(2026, 11, day), date(2026, 11, day))
                if w.workout_id == workout_id)


# ---- random sequences -----------------------------------------------------------------------------


READS = ("get_workout_by_id", "get_workouts")
WRITES = ("upload_workout", "schedule_workout", "unschedule_workout", "delete_workout", "update_workout")


def _chaos(sync, rng, rate):
    """Every provider call may fail, before or after taking effect."""
    originals = {name: getattr(sync.client, name) for name in READS + WRITES}

    def faulty(name, original):
        def call(*args, **kwargs):
            if rng.random() >= rate:
                return original(*args, **kwargs)
            kind = rng.choice(["refused", "400", "401", "429", "net", "500", "lost", "crash", "crash_after"]
                              if name in WRITES else ["429", "net", "crash"])
            setattr(sync.client, name, original)
            restore = _fault(sync, name, kind)
            try:
                return getattr(sync.client, name)(*args, **kwargs)
            finally:
                restore()
                setattr(sync.client, name, call)
        return call

    for name, original in originals.items():
        setattr(sync.client, name, faulty(name, original))

    def restore():
        for name, original in originals.items():
            setattr(sync.client, name, original)
    return restore


def _check_converged(plan, links, sync, external):
    schedule = sync.client.schedule
    for sid, session in plan.items():
        workout_id = links[sid]["workout_id"]
        days = [day for w, day in schedule.values() if w == workout_id]
        assert days == [session.date.isoformat()], (sid, days)
        assert links[sid]["status"] == "ok" and links[sid]["move_date"] is None, (sid, links[sid])
        remote = sync.client.workouts[workout_id]
        expected = sync.build_workout_payload(session)
        assert remote["workoutName"] == expected["workoutName"]
        assert (remote["description"].partition("\n")[2]) == (expected.get("description") or "")
        assert workout_fingerprint(remote) == workout_fingerprint(expected)
    assert set(links) == set(plan)
    ours = {links[sid]["workout_id"] for sid in plan}
    foreign = {key: value for key, value in schedule.items() if value[0] not in ours}
    assert foreign == external
    assert set(sync.client.workouts) == ours | {workout_id for workout_id, _ in external.values()}


@pytest.mark.parametrize("edits", [False, True], ids=["moves", "moves-and-edits"])
@pytest.mark.parametrize("seed", range(150))
def test_random_moves_deletions_and_failures_converge_to_one_entry_per_session(world, writable, seed, edits):
    plan, links, sync = world
    rng = random.Random(seed)
    outside = sync.client.upload_workout({"workoutName": "Uscita del club", "description": "",
                                          "sportType": {"sportTypeKey": "running"}})["workoutId"]
    sync.client.schedule_workout(outside, "2026-11-06")
    external = dict(sync.client.schedule)
    uploads = sync.client.uploads

    def day():
        return rng.randint(2, 12)

    def by_session():
        entries = {}
        for workout_id, day in sync.client.schedule.values():
            title = sync.client.workouts[workout_id]["workoutName"]
            entries.setdefault(title.split(" v")[0], set()).add(day)
        return entries

    created = 0
    for step in range(30):
        before = by_session()
        action = rng.choice(["move"] * 6 + ["add", "delete", "route", "replace"] + (["edit", "edit", "edit_and_move"] if edits else []))
        if action == "add" or not plan:
            if len(plan) < 3:
                created += 1
                plan[f"s{created}"] = _session(day(), title=f"Seduta {created}")
        else:
            sid = rng.choice(sorted(plan))
            session = plan[sid]
            link = links.get(sid, {})
            if action == "move":
                plan[sid] = replace(session, date=date(2026, 11, day()))
            elif action in ("edit", "edit_and_move"):
                plan[sid] = replace(
                    session, date=date(2026, 11, day()) if action == "edit_and_move" else session.date,
                    title=f"{session.title.split(' v')[0]} v{step}", description=f"Note {step}",
                    steps=[Step("interval", "time", rng.randint(10, 90))],
                )
            elif action == "delete":
                del plan[sid]
            else:
                entries = [w for w in sync.list_scheduled_workouts(date(2026, 11, 1), date(2026, 11, 30))
                           if w.workout_id == link.get("workout_id")]
                source, target = rng.choice(entries) if entries else None, date(2026, 11, day())
                if source:
                    restore = _chaos(sync, rng, 0.25)
                    try:
                        if action == "route":
                            sync.reschedule_workout(
                                source, target, managed_tokens={source.workout_id: {link["managed_token"]}},
                                track=garmin_push.move_tracker("u", sync))
                        else:
                            sync.replace_all(
                                [ChangedSession(replace(session, date=target), source, "a", "b")],
                                confirm_external_ids=[source.workout_id], track=garmin_push.move_tracker("u", sync),
                                apply_owned=lambda change, entry, definition: garmin_push.apply_owned_change(
                                    "u", sync, change, entry, definition),
                            )
                    except (Crash, requests.RequestException, GarminConnectConnectionError, garmin_sync.GarminSyncError):
                        pass
                    finally:
                        restore()

        restore = _chaos(sync, rng, rng.choice([0, 0.15, 0.4]))
        try:
            _interrupted(sync)
        finally:
            restore()
        after = by_session()
        for sid, session in plan.items():
            name = session.title.split(" v")[0]
            if name in before:
                assert after.get(name), (seed, step, sid, before, after)
                if action in ("edit", "edit_and_move"):
                    assert after[name] & (before[name] | {session.date.isoformat()}), (seed, step, sid)

    for _ in range(3):
        run(sync)
    _check_converged(plan, links, sync, external)
    if not edits:
        # One upload per session, however many times its requests failed.
        assert sync.client.uploads - uploads <= created * 2


# ---- direct calendar actions ----------------------------------------------------------------------


@pytest.fixture
def api(world, writable, monkeypatch):
    plan, links, sync = world
    app = FastAPI()
    app.include_router(routes_garmin.router)
    app.dependency_overrides[routes_garmin.current_user_id] = lambda: "u"
    monkeypatch.setattr(garmin_push, "sync_lock", lambda _: nullcontext(True))
    monkeypatch.setattr(garmin_push, "ownership_tokens", lambda _, ids: {
        link["workout_id"]: {link["managed_token"]} for link in links.values() if link.get("workout_id") in ids})
    monkeypatch.setattr(garmin_session, "run", lambda _, work: work(sync))
    client = TestClient(app)

    def reschedule(day, new_day, sid="a"):
        source = _entry(sync, day, links[sid]["workout_id"])
        return client.post("/garmin/workouts/reschedule", json={
            "workout": {"scheduled_workout_id": source.scheduled_workout_id, "workout_id": source.workout_id,
                        "date": source.date.isoformat(), "sport": source.sport, "title": source.title},
            "new_date": f"2026-11-{new_day:02d}"})

    return plan, links, sync, reschedule


@pytest.mark.parametrize(("method", "kind"), [
    ("unschedule_workout", "net"), ("unschedule_workout", "429"), ("schedule_workout", "lost"),
])
def test_a_direct_move_that_fails_half_way_is_recorded_and_cleaned_up(api, method, kind):
    plan, links, sync, reschedule = api
    plan["a"] = _session(3)
    run(sync)
    restore = _fault(sync, method, kind)
    response = reschedule(3, 5)
    restore()
    assert response.status_code == 200 and response.json()["success"] is False
    assert links["a"]["status"] == "pending" and links["a"]["pushed_hash"] is None
    assert links["a"]["move_date"] == date(2026, 11, 5)
    run(sync)  # the database still says the 3rd
    assert _days(sync) == [3] and links["a"]["status"] == "ok" and links["a"]["move_date"] is None


@pytest.mark.parametrize("session_day", [3, 5, 7])
def test_the_reconciler_still_tracks_the_entry_after_a_direct_move(api, session_day):
    plan, links, sync, reschedule = api
    plan["a"] = _session(3)
    run(sync)
    assert reschedule(3, 5).json()["success"] is True
    assert links["a"]["status"] == "ok" and links["a"]["move_date"] is None
    plan["a"] = _session(session_day)
    run(sync)
    assert _days(sync) == [session_day] and sync.client.uploads == 1
    assert run(sync).pushed == 0


def test_an_entry_moved_directly_beyond_the_window_is_not_forgotten(api, monkeypatch):
    plan, links, sync, reschedule = api
    monkeypatch.setattr(garmin_push, "_today", lambda: TODAY)
    plan["a"] = _session(3)
    run(sync)
    source = _entry(sync, 3, links["a"]["workout_id"])
    assert sync.reschedule_workout(source, date(2027, 1, 15), managed_tokens={
        source.workout_id: {links["a"]["managed_token"]}}, track=garmin_push.move_tracker("u", sync)).success
    assert links["a"]["garmin_date"] == date(2027, 1, 15)
    run(sync)
    assert sync.client.calendar() == [("2026-11-03", "Corsa facile")] and sync.client.uploads == 1


def test_a_direct_move_waits_for_a_pending_move_to_another_day(api):
    plan, links, sync, reschedule = api
    _partial_move((plan, links, sync))
    before = dict(sync.client.schedule)
    response = reschedule(3, 9)
    assert (response.status_code, response.json()["category"]) == (409, "sync_running")
    assert sync.client.schedule == before and links["a"]["move_date"] == date(2026, 11, 5)
    # Repeating the pending move itself is allowed, and the reconciler then finalizes it.
    assert reschedule(3, 5).json()["success"] is True
    run(sync)
    assert _days(sync) == [5] and links["a"]["status"] == "ok" and links["a"]["move_date"] is None


def test_a_direct_move_of_a_copy_the_user_added_leaves_the_link_alone(api):
    plan, links, sync, reschedule = api
    plan["a"] = _session(3)
    run(sync)
    sync.client.schedule_workout(links["a"]["workout_id"], "2026-11-20")
    before = dict(links["a"])
    assert reschedule(20, 21).json()["success"] is True
    assert links["a"] == before
    plan["a"] = _session(5)
    run(sync)
    assert _days(sync) == [5, 21]


def test_the_direct_route_and_the_reconciler_exclude_each_other(api, monkeypatch):
    plan, links, sync, reschedule = api
    plan["a"] = _session(3)
    run(sync)
    held = []

    @contextmanager
    def lock(_user):
        acquired = not held
        if acquired:
            held.append(True)
        try:
            yield acquired
        finally:
            if acquired:
                held.pop()

    monkeypatch.setattr(garmin_push, "sync_lock", lock)
    schedule = sync.client.schedule_workout
    seen = []

    def interleaved(workout_id, day):
        with garmin_push.sync_lock("u"):  # nested acquisition is refused, as in PostgreSQL
            pass
        seen.append(reschedule(3, 9).status_code)
        return schedule(workout_id, day)

    monkeypatch.setattr(sync.client, "schedule_workout", interleaved)
    plan["a"] = _session(5)
    with garmin_push.sync_lock("u") as acquired:
        assert acquired
        run(sync)
    assert seen == [409] and _days(sync) == [5]


@pytest.mark.parametrize(("method", "kind"), [("unschedule_workout", "429"), ("upload_workout", "lost")])
@pytest.mark.parametrize("then", [3, 5])
@pytest.mark.parametrize("target", [3, 5])
def test_apply_plan_sync_records_a_partial_replacement(world, writable, monkeypatch, method, kind, then, target):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    monkeypatch.setattr(garmin_push, "sync_lock", lambda _: nullcontext(True))
    workout = _entry(sync, 3, links["a"]["workout_id"])
    plan["a"] = _session(target, title="Corsa nuova")
    preview = service.PlanPreview(to_create=[], diff=None, sync=sync)
    restore = _fault(sync, method, kind)
    [result] = service.apply_plan_sync(preview, [ChangedSession(plan["a"], workout, "a", "b")],
                                       confirm_external_ids=[workout.workout_id], user_id="u")
    restore()
    assert not result.success
    assert links["a"]["replacement"]["garmin_date"] == f"2026-11-{target:02d}"
    assert (workout.workout_id, "2026-11-03") in sync.client.schedule.values()
    plan["a"] = _session(then, title="Corsa facile")
    run(sync)
    assert _days(sync) == [then] and set(sync.client.workouts) == {workout.workout_id}
    assert links["a"]["status"] == "ok" and links["a"]["move_date"] is None


def test_replace_all_keeps_the_ownership_marker_when_it_updates_a_moved_workout(world, writable):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    workout = _entry(sync, 3, links["a"]["workout_id"])
    [result] = sync.replace_all([ChangedSession(_session(5, title="Corsa nuova"), workout, "a", "b")],
                                confirm_external_ids=[workout.workout_id])
    assert result.success
    assert garmin_sync.has_passo_marker(sync.client.workouts[workout.workout_id], links["a"]["managed_token"])


def test_apply_plan_sync_refuses_to_write_while_a_sync_holds_the_lock(world, writable, monkeypatch):
    plan, links, sync = world
    monkeypatch.setattr(garmin_push, "sync_lock", lambda _: nullcontext(False))
    with pytest.raises(garmin_sync.GarminMutationError) as error:
        service.apply_plan_sync(service.PlanPreview(to_create=[_session(3)], diff=None, sync=sync), user_id="u")
    assert error.value.category == "sync_running" and sync.client.workouts == {}


# ---- the persisted link ---------------------------------------------------------------------------


@pytest.fixture
def local_links(monkeypatch):
    url = os.getenv("PASSO_TEST_DATABASE_URL")
    if not url:
        pytest.skip("PASSO_TEST_DATABASE_URL non configurato: richiede PostgreSQL locale isolato")
    info = conninfo_to_dict(url)
    if info.get("host") not in ("localhost", "127.0.0.1", "::1", "/tmp", "/private/tmp"):
        pytest.fail("I test di integrazione rifiutano database remoti")
    schema = "passo_test_" + uuid4().hex
    with psycopg.connect(url) as conn:
        conn.execute(f'CREATE SCHEMA "{schema}"')

    def connect():
        return psycopg.connect(url, options=f"-c search_path={schema} -c statement_timeout=8000")

    monkeypatch.setattr(db, "connect", connect)
    monkeypatch.setattr(garmin_push, "WRITE_PAUSE_S", 0)
    monkeypatch.setattr(garmin_push, "garmin_readonly", lambda: False)
    db.ensure_schema()
    history.ensure_schema()
    plan_store.ensure_schema()
    programs.ensure_schema()
    # A link table as the previous release left it, with a pushed row.
    with connect() as conn:
        conn.execute("""CREATE TABLE garmin_link (user_id TEXT NOT NULL, session_id UUID NOT NULL, workout_id BIGINT,
                     scheduled_id BIGINT, garmin_date DATE, pushed_hash TEXT, status TEXT NOT NULL DEFAULT 'pending',
                     error TEXT, attempts INTEGER NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                     PRIMARY KEY (user_id, session_id))""")
        conn.execute("INSERT INTO garmin_link(user_id,session_id,workout_id,status) VALUES('old',%s,1,'ok')", [uuid4()])
    garmin_push.ensure_schema()
    garmin_push.ensure_schema()
    try:
        yield connect
    finally:
        with psycopg.connect(url) as conn:
            conn.execute(f'DROP SCHEMA "{schema}" CASCADE')


def test_a_pending_move_survives_a_restart_and_leaves_the_window_in_postgres(local_links):
    from .test_garmin_push import FakeSync

    with local_links() as conn:
        assert conn.execute("SELECT move_date, workout_id FROM garmin_link WHERE user_id='old'").fetchone() == (None, 1)
        assert conn.execute("""SELECT relrowsecurity FROM pg_class
                            WHERE oid = 'garmin_link'::regclass""").fetchone() == (True,)
    today = programs._today()
    old, new = today, today + timedelta(days=2)
    db.ensure_plan("u", plan_id="running", name="running")
    saved = plan_store.create_session(
        "u", {"date": old.isoformat(), "sport": "running", "title": "Corsa facile", "steps": []},
        origin="import", plan_id="running")
    sync = FakeSync()

    def move(day):
        with local_links() as conn:
            conn.execute("UPDATE plan_session SET date=%s WHERE id=%s", [day, saved["id"]])

    def link():
        return garmin_push._fresh_link("u", saved["id"])

    assert garmin_push.reconcile("u", sync, today=today).pushed == 1
    move(new)
    restore = _fault(sync, "unschedule_workout", "crash")
    with pytest.raises(Crash):
        garmin_push.reconcile("u", sync, today=today)
    restore()
    assert (link()["status"], link()["pushed_hash"], link()["garmin_date"], link()["move_date"]) == (
        "pending", None, old, new)
    later = today + timedelta(days=10)  # both days are now before the window
    assert garmin_push.status("u", later)["counts"]["pending"] == 1
    assert garmin_push.reconcile("u", sync, today=later).pushed == 1
    assert [day for _, day in sync.client.schedule.values()] == [new.isoformat()]
    assert link()["status"] == "ok" and link()["move_date"] is None and link()["garmin_date"] == new
    assert garmin_push.status("u", later)["counts"] == {"ok": 0, "pending": 0, "failed": 0}


def test_reconcile_does_not_claim_a_user_copy_at_the_move_destination(world, writable):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    workout_id = links["a"]["workout_id"]
    copied_id = sync.client.schedule_workout(workout_id, "2026-11-05")["workoutScheduleId"]

    plan["a"] = _session(5)
    run(sync)
    plan["a"] = _session(7)
    run(sync)

    assert sync.client.schedule[copied_id] == (workout_id, "2026-11-05")
    assert links["a"]["scheduled_id"] != copied_id
    del plan["a"]
    run(sync)
    assert sync.client.schedule == {copied_id: (workout_id, "2026-11-05")}


@pytest.mark.parametrize("move", [False, True])
def test_user_copy_on_the_recorded_day_survives_move_or_removal(world, writable, move):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    workout_id = links["a"]["workout_id"]
    copied_id = sync.client.schedule_workout(workout_id, "2026-11-03")["workoutScheduleId"]

    if move:
        plan["a"] = _session(5)
    else:
        del plan["a"]
    run(sync)

    assert sync.client.schedule[copied_id] == (workout_id, "2026-11-03")
    assert _days(sync) == ([3, 5] if move else [3])


def test_reconcile_follows_the_recorded_entry_after_direct_move_even_with_a_copy_at_home(api):
    plan, links, sync, reschedule = api
    plan["a"] = _session(3)
    run(sync)
    workout_id = links["a"]["workout_id"]
    assert reschedule(3, 5).json()["success"]
    copied_id = sync.client.schedule_workout(workout_id, "2026-11-03")["workoutScheduleId"]

    run(sync)

    assert _days(sync) == [3, 3]
    assert links["a"]["scheduled_id"] != copied_id
    assert sync.client.schedule[copied_id] == (workout_id, "2026-11-03")


def test_a_pure_move_does_not_rewrite_the_definition(world, writable, monkeypatch):
    plan, links, sync = world
    plan["a"] = _session(3, description="Stesso contenuto")
    run(sync)
    workout_id = links["a"]["workout_id"]
    writes = []
    monkeypatch.setattr(sync.client, "update_workout", lambda *args: writes.append(args))

    plan["a"] = _session(5, description="Stesso contenuto")
    run(sync)
    run(sync)

    assert writes == [] and _days(sync) == [5]
    assert links["a"]["workout_id"] == workout_id


@pytest.mark.parametrize(("method", "kind"), [
    ("upload_workout", "net"), ("upload_workout", "lost"), ("upload_workout", "crash_after"),
    ("schedule_workout", "net"), ("schedule_workout", "lost"), ("schedule_workout", "crash_after"),
    ("unschedule_workout", "net"), ("unschedule_workout", "crash_after"),
    ("delete_workout", "net"), ("delete_workout", "crash_after"),
])
@pytest.mark.parametrize("target", [3, 5])
def test_an_edit_schedules_the_new_content_before_releasing_the_old(world, writable, method, kind, target):
    plan, links, sync = world
    plan["a"] = _session(3, description="Prima")
    run(sync)
    old_id = links["a"]["workout_id"]
    plan["a"] = _session(target, description="Dopo")
    restore = _fault(sync, method, kind)
    try:
        _interrupted(sync)
    finally:
        restore()

    entries = set(sync.client.schedule.values())
    scheduled_new = any(w != old_id and day == f"2026-11-{target:02d}" for w, day in entries)
    assert (old_id, "2026-11-03") in entries or scheduled_new
    if method in ("upload_workout", "schedule_workout"):
        assert (old_id, "2026-11-03") in entries

    run(sync)
    new_id = links["a"]["workout_id"]
    assert new_id != old_id
    assert sync.client.schedule == {links["a"]["scheduled_id"]: (new_id, f"2026-11-{target:02d}")}
    assert set(sync.client.workouts) == {new_id}
    assert sync.client.workouts[new_id]["description"].endswith("\nDopo")
    assert links["a"]["status"] == "ok" and not links["a"].get("replacement")
    assert run(sync).pushed == 0


@pytest.mark.parametrize("after", ["edit", "disable", "delete"])
def test_edit_of_partial_move_recovers_both_workouts_when_the_plan_changes(world, writable, after):
    plan, links, sync = world
    _partial_move(world)
    old_id = links["a"]["workout_id"]
    user_copy = sync.client.schedule_workout(old_id, "2026-11-20")["workoutScheduleId"]
    old_payload = dict(sync.client.workouts[old_id])
    plan["a"] = _session(7, title="Modifica")
    restore = _fault(sync, "schedule_workout", "lost")
    run(sync)
    restore()
    active = plan["a"]
    if after == "edit":
        plan["a"] = _session(8, title="Ultima")
    elif after == "disable":
        active = plan.pop("a")
    else:
        del plan["a"]

    run(sync)
    assert sync.client.schedule[user_copy] == (old_id, "2026-11-20")
    assert sync.client.workouts[old_id] == old_payload
    if after == "edit":
        assert sync.client.calendar() == [("2026-11-08", "Ultima"), ("2026-11-20", "Corsa facile")]
        assert len(sync.client.workouts) == 2
    else:
        assert sync.client.schedule == {user_copy: (old_id, "2026-11-20")}
        assert set(sync.client.workouts) == {old_id} and links == {}
        if after == "disable":
            plan["a"] = active
            run(sync)
            assert sync.client.calendar() == [("2026-11-07", "Modifica"), ("2026-11-20", "Corsa facile")]


@pytest.mark.parametrize("method", ["upload_workout", "schedule_workout", "delete_workout"])
@pytest.mark.parametrize("disabled", [False, True])
def test_replacement_is_durable_across_a_failed_call_and_program_deactivation(local_links, method, disabled):
    from .test_garmin_push import FakeSync

    with local_links() as conn:
        assert conn.execute("""SELECT move_scheduled_id, replacement FROM garmin_link
                               WHERE user_id='old'""").fetchone() == (None, None)
    today = programs._today()
    db.ensure_plan("u", plan_id="running", name="running")
    saved = plan_store.create_session(
        "u", {"date": today.isoformat(), "sport": "running", "title": "Corsa facile", "steps": []},
        origin="import", plan_id="running")
    sync = FakeSync()
    garmin_push.reconcile("u", sync, today=today)
    with local_links() as conn:
        conn.execute("UPDATE plan_session SET title='Corsa nuova' WHERE id=%s", [saved["id"]])
    restore = _fault(sync, method, "crash_after")
    try:
        with pytest.raises(Crash):
            garmin_push.reconcile("u", sync, today=today)
    finally:
        restore()

    pending = garmin_push._fresh_link("u", saved["id"])
    replacement = pending["replacement"]
    assert replacement["garmin_date"] == today.isoformat()
    assert replacement["managed_token"] != pending["managed_token"]
    assert bool(replacement.get("workout_id")) == (method != "upload_workout")
    assert bool(replacement.get("scheduled_id")) == (method == "delete_workout")
    if disabled:
        assert db.set_plan_active("u", "running", False)
    garmin_push.reconcile("u", sync, today=today + timedelta(days=3))
    if disabled:
        assert garmin_push._links("u") == {} and sync.client.workouts == {} and sync.client.schedule == {}
    else:
        assert sync.client.calendar() == [(today.isoformat(), "Corsa nuova")]
        assert len(sync.client.workouts) == 1
        assert garmin_push._fresh_link("u", saved["id"])["replacement"] is None


def test_cleanup_checks_user_copies_in_the_already_loaded_calendar_month(world, writable):
    plan, links, sync = world
    plan["a"] = _session(9)
    run(sync)
    workout_id = links["a"]["workout_id"]
    copied_id = sync.client.schedule_workout(workout_id, "2026-11-03")["workoutScheduleId"]

    del plan["a"]
    garmin_push.reconcile("u", sync, today=date(2026, 11, 8))

    assert sync.client.schedule == {copied_id: (workout_id, "2026-11-03")}
    assert set(sync.client.workouts) == {workout_id} and links == {}


def test_a_direct_move_never_claims_an_existing_user_copy(api):
    plan, links, sync, reschedule = api
    plan["a"] = _session(3)
    run(sync)
    workout_id = links["a"]["workout_id"]
    sync.client.schedule_workout(workout_id, "2026-11-05")
    before = dict(sync.client.schedule)

    response = reschedule(3, 5)

    assert response.status_code == 409 and response.json()["category"] == "workout_changed"
    assert sync.client.schedule == before
    assert links["a"]["move_date"] is None


def test_reconcile_does_not_schedule_a_workout_that_garmin_could_move_from_a_user_copy(world, writable, monkeypatch):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    old_id = links["a"]["workout_id"]
    copied_id = sync.client.schedule_workout(old_id, "2026-11-20")["workoutScheduleId"]
    schedule = sync.client.schedule_workout

    def reuse_latest_entry(workout_id, day):
        if workout_id == old_id:
            sync.client.schedule[copied_id] = (old_id, day)
            return {"workoutScheduleId": copied_id}
        return schedule(workout_id, day)

    monkeypatch.setattr(sync.client, "schedule_workout", reuse_latest_entry)
    plan["a"] = _session(5)
    run(sync)

    assert sync.client.schedule[copied_id] == (old_id, "2026-11-20")
    assert _days(sync) == [5, 20]


def test_status_is_pending_after_a_direct_move_away_from_the_database_day(local_links, writable, monkeypatch):
    from .test_garmin_push import FakeSync

    today = programs._today()
    monkeypatch.setattr(garmin_push, "_today", lambda: today)
    db.ensure_plan("u", plan_id="running", name="running")
    saved = plan_store.create_session(
        "u", {"date": today.isoformat(), "sport": "running", "title": "Corsa facile", "steps": []},
        origin="import", plan_id="running")
    sync = FakeSync()
    garmin_push.reconcile("u", sync, today=today)
    link = garmin_push._fresh_link("u", saved["id"])
    source, = sync.list_scheduled_workouts(today, today)
    assert sync.reschedule_workout(
        source, today + timedelta(days=2),
        managed_tokens={source.workout_id: {link["managed_token"]}}, track=garmin_push.move_tracker("u", sync),
    ).success
    assert garmin_push.status("u", today)["counts"] == {"ok": 0, "pending": 1, "failed": 0}
    garmin_push.reconcile("u", sync, today=today)
    assert garmin_push.status("u", today)["counts"] == {"ok": 1, "pending": 0, "failed": 0}


@pytest.mark.parametrize("copied_day", [3, 20])
def test_retry_does_not_claim_user_copy_of_a_replacement_that_has_only_uploaded(world, writable, copied_day):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    old_id = links["a"]["workout_id"]
    plan["a"] = _session(3, title="Corsa nuova")
    restore = _fault(sync, "upload_workout", "lost")
    run(sync)
    restore()
    candidate_id, = set(sync.client.workouts) - {old_id}
    day = f"2026-11-{copied_day:02d}"
    copied_id = sync.client.schedule_workout(candidate_id, day)["workoutScheduleId"]

    run(sync)
    new_id = links["a"]["workout_id"]
    assert new_id not in (candidate_id, old_id)
    assert sync.client.schedule == {copied_id: (candidate_id, day), links["a"]["scheduled_id"]: (new_id, "2026-11-03")}
    assert set(sync.client.workouts) == {candidate_id, new_id}
