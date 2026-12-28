"""Links written before Passo marked its workouts, and two other gaps of the reconciler."""

from contextlib import nullcontext
from datetime import date

import pytest
import requests
from fastapi import FastAPI
from fastapi.testclient import TestClient

from training_plan import garmin_push, garmin_sync, service
from training_plan.api import garmin_session, routes_garmin
from training_plan.garmin_sync import ChangedSession, GarminMutationError, has_passo_marker, marker_token
from training_plan.models import RepeatBlock, Step, TrainingSession

from .test_garmin_moves import local_links  # noqa: F401
from .test_garmin_push import TODAY, Crash, FakeSync, _fault, _session, run, world  # noqa: F401

CALLS = ("get_workout_by_id", "get_workouts", "upload_workout", "update_workout", "delete_workout",
         "schedule_workout", "unschedule_workout")


def _release(links, sync, sid, session):
    """What the previous release left after sending a session: no marker, no token."""
    session = garmin_push.effective(session)
    workout_id = sync.client.upload_workout(sync.build_workout_payload(session))["workoutId"]
    scheduled_id = sync.client.schedule_workout(workout_id, session.date.isoformat())["workoutScheduleId"]
    links[sid] = {"workout_id": workout_id, "scheduled_id": scheduled_id, "garmin_date": session.date,
                  "pushed_hash": garmin_push._legacy_hash(sync, session), "status": "ok", "attempts": 0}
    return workout_id


def _spy(sync):
    calls = []
    for name in CALLS:
        original = getattr(sync.client, name)

        def spy(*args, _name=name, _original=original):
            calls.append(_name)
            return _original(*args)

        setattr(sync.client, name, spy)
    return calls


def _state(sync):
    return (dict(sync.client.schedule), {key: dict(value) for key, value in sync.client.workouts.items()})


def _owned(links, sync, sid="a"):
    link = links[sid]
    return has_passo_marker(sync.client.workouts[link["workout_id"]], link.get("managed_token"))


def test_the_old_hash_is_the_one_the_committed_release_wrote():
    session = TrainingSession(
        date=date(2026, 11, 3), sport="running", title="Ripetute | soglia",
        description="6 x 800 | note\nseconda riga",
        steps=[Step("warmup", "time", 10), RepeatBlock(3, [Step("interval", "distance", 800), Step("recovery", "time", 2)])])
    # Produced by running `content_hash` of commit a58dfed.
    assert garmin_push._legacy_hash(FakeSync(), session) == (
        "2026-11-03|Ripetute | soglia|6 x 800 | note\nseconda riga|624542d1425ae16d")


@pytest.mark.parametrize("description", [None, "Piano | leggero\nsenza fretta"])
def test_an_untouched_old_workout_is_marked_once_and_left_on_the_calendar(world, description):
    plan, links, sync = world
    plan["a"] = _session(3, description=description)
    workout_id = _release(links, sync, "a", plan["a"])
    entries = dict(sync.client.schedule)
    calls = _spy(sync)
    report = run(sync)
    assert (report.pushed, report.failed, report.deleted) == (0, 0, 0)
    assert calls == ["get_workout_by_id", "update_workout", "get_workout_by_id"]
    assert sync.client.schedule == entries and list(sync.client.workouts) == [workout_id]
    assert links["a"]["status"] == "ok" and _owned(links, sync)
    assert sync.client.workouts[workout_id]["description"].partition("\n")[2] == (description or "")
    calls.clear()
    run(sync)
    run(sync)
    assert calls == []


def _apply(plan, change):
    if change == "move":
        plan["a"] = _session(5)
    elif change == "edit":
        plan["a"] = _session(3, steps=[Step("interval", "time", 45)])
    elif change == "edit_move":
        plan["a"] = _session(5, title="Corsa lunga")
    elif change == "delete":
        del plan["a"]
    elif change == "short":
        plan["a"] = _session(6, title="Breve")


def _expected(plan):
    return sorted((s.date.isoformat(), s.title) for s in plan.values())


@pytest.mark.parametrize("change", ["move", "edit", "edit_move", "delete", "short"])
def test_a_session_changed_before_the_first_pass_leaves_one_workout(world, change):
    plan, links, sync = world
    plan["a"] = _session(3)
    _release(links, sync, "a", plan["a"])
    _apply(plan, change)
    assert run(sync).failed == 0
    assert sync.client.calendar() == _expected(plan)
    assert len(sync.client.workouts) == len(plan)
    assert not plan or (links["a"]["status"] == "ok" and _owned(links, sync))
    assert plan or links == {}


def _user_edits(sync, workout_id, what):
    remote = dict(sync.client.workouts[workout_id])
    if what == "title":
        remote["workoutName"] = "La mia corsa"
    elif what == "description":
        remote["description"] = "cambiata da me"
    else:
        remote["workoutSegments"] = [{"workoutSteps": [{"stepType": {"stepTypeKey": "rest"}}]}]
    sync.client.workouts[workout_id] = remote


@pytest.mark.parametrize("what", ["title", "description", "steps"])
@pytest.mark.parametrize("change", ["none", "move", "edit_move", "delete"])
def test_an_old_workout_edited_on_garmin_stays_the_users(world, what, change):
    plan, links, sync = world
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    recorded = dict(links["a"])
    _user_edits(sync, workout_id, what)
    _apply(plan, change)
    before = _state(sync)
    report = run(sync)
    assert (report.failed, report.pushed, report.deleted) == (1, 0, 0)
    assert _state(sync) == before
    assert links["a"]["status"] == "failed" and links["a"]["error"] == garmin_push.LEGACY_EXTERNAL
    assert len(garmin_push.LEGACY_EXTERNAL) <= garmin_push.MAX_ERROR_LENGTH
    for key in ("workout_id", "scheduled_id", "garmin_date", "pushed_hash"):
        assert links["a"][key] == recorded[key]
    assert not links["a"].get("managed_token")
    calls = _spy(sync)
    run(sync)
    assert calls == [] and _state(sync) == before


@pytest.mark.parametrize("change", ["none", "move", "delete"])
def test_once_the_user_takes_it_off_the_calendar_passo_catches_up(world, change):
    plan, links, sync = world
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    _user_edits(sync, workout_id, "title")
    _apply(plan, change)
    run(sync)
    sync.client.unschedule_workout(links["a"]["scheduled_id"])
    assert run(sync).failed == 0
    assert sync.client.calendar() == _expected(plan)
    assert sync.client.workouts[workout_id]["workoutName"] == "La mia corsa"
    assert not plan or (links["a"]["workout_id"] != workout_id and _owned(links, sync))
    assert plan or links == {}


@pytest.mark.parametrize("change", ["none", "move", "delete"])
def test_a_link_without_a_recorded_hash_proves_nothing(world, change):
    plan, links, sync = world
    plan["a"] = _session(3)
    _release(links, sync, "a", plan["a"])
    links["a"].update(pushed_hash=None, status="pending")
    _apply(plan, change)
    before = _state(sync)
    assert run(sync).failed == 1
    assert _state(sync) == before
    assert links["a"]["pushed_hash"] is None and links["a"]["error"] == garmin_push.LEGACY_EXTERNAL


def test_a_workout_two_links_point_at_is_nobodys(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    _release(links, sync, "a", plan["a"])
    plan["b"] = _session(3)
    links["b"] = dict(links["a"])
    before = _state(sync)
    assert run(sync).failed == 2
    assert _state(sync) == before


def test_an_old_workout_gone_from_the_library_is_sent_again(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    sync.client.delete_workout(_release(links, sync, "a", plan["a"]))
    assert run(sync).pushed == 1
    assert sync.client.calendar() == _expected(plan) and _owned(links, sync)


@pytest.mark.parametrize("change", ["none", "move", "delete"])
@pytest.mark.parametrize(("method", "kind"), [
    ("update_workout", "net"), ("update_workout", "429"), ("update_workout", "lost"), ("update_workout", "crash"),
    ("update_workout", "crash_after"), ("update_workout", "401"), ("get_workout_by_id", "net"),
    ("get_workout_by_id", "crash"),
])
def test_an_interrupted_marking_is_resumed(world, change, method, kind):
    plan, links, sync = world
    plan["a"] = _session(3)
    _release(links, sync, "a", plan["a"])
    recorded = dict(links["a"])
    entries = dict(sync.client.schedule)
    restore = _fault(sync, method, kind)
    try:
        run(sync)
    except (Crash, requests.HTTPError):
        pass
    restore()
    assert sync.client.schedule == entries
    assert links["a"]["pushed_hash"] == recorded["pushed_hash"]
    assert links["a"]["workout_id"] == recorded["workout_id"]
    token = links["a"].get("managed_token")
    _apply(plan, change)
    assert run(sync).failed == 0
    assert sync.client.calendar() == _expected(plan) and len(sync.client.workouts) == len(plan)
    if plan:
        assert _owned(links, sync) and token in (None, links["a"]["managed_token"])


def test_a_marker_garmin_did_not_keep_is_not_trusted(world, monkeypatch):
    plan, links, sync = world
    plan["a"] = _session(3)
    _release(links, sync, "a", plan["a"])
    update = sync.client.update_workout
    monkeypatch.setattr(sync.client, "update_workout", lambda *_: None)
    plan["a"] = _session(5)
    before = _state(sync)
    assert run(sync).failed == 1
    assert _state(sync) == before and links["a"].get("legacy_check") is None
    monkeypatch.setattr(sync.client, "update_workout", update)
    assert run(sync).failed == 0
    assert sync.client.calendar() == _expected(plan)


def test_readonly_keeps_what_is_needed_to_recover_later(world, monkeypatch):
    plan, links, sync = world
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    recorded = dict(links["a"])
    plan.clear()
    monkeypatch.setattr(garmin_push, "garmin_readonly", lambda: True)
    calls = _spy(sync)
    assert run(sync).stopped_early == "read_only"
    garmin_push.claim_legacy("u", {workout_id}, sync)
    assert garmin_push.removal_verified("u", "a", lambda _, work: work(sync)) is False
    assert calls == [] and links == {"a": recorded}
    monkeypatch.setattr(garmin_push, "garmin_readonly", lambda: False)
    assert run(sync).deleted == 1 and sync.client.calendar() == []


def test_a_past_old_workout_is_left_alone(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    _release(links, sync, "a", plan["a"])
    recorded = dict(links["a"])
    calls = _spy(sync)
    garmin_push.reconcile("u", sync, today=date(2026, 11, 20))
    assert calls == [] and links["a"] == recorded


def test_ids_written_by_the_readonly_client_are_not_looked_up(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    links["a"] = {"workout_id": 9_000_000_001, "scheduled_id": 9_000_000_002, "garmin_date": plan["a"].date,
                  "pushed_hash": garmin_push._legacy_hash(sync, plan["a"]), "status": "ok", "attempts": 0}
    assert run(sync).pushed == 1
    assert sync.client.calendar() == _expected(plan) and _owned(links, sync)


# ---- two sessions that look the same --------------------------------------------------------------


@pytest.mark.parametrize("count", [2, 3])
def test_sessions_with_the_same_day_sport_and_title_are_all_sent(world, count):
    plan, links, sync = world
    for index in range(count):
        plan[f"s{index}"] = _session(3, steps=[Step("interval", "time", 10 + index)])
    report = run(sync)
    assert (report.pushed, report.failed) == (count, 0)
    assert len(sync.client.schedule) == count
    assert len({link["workout_id"] for link in links.values()}) == count
    assert run(sync).pushed == 0


def test_a_second_identical_session_added_later_is_sent(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    plan["b"] = _session(3)
    report = run(sync)
    assert (report.pushed, report.adopted, report.failed) == (1, 0, 0)
    assert links["a"]["workout_id"] != links["b"]["workout_id"] and len(sync.client.schedule) == 2


def test_preview_offers_to_create_the_second_identical_session(world):
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    plan["b"] = _session(3)
    diff = garmin_push.preview("u", sync, today=TODAY)
    assert diff.to_create == [plan["b"]]


# ---- preview and deletion response ----------------------------------------------------------------


@pytest.mark.parametrize(("change", "field"), [
    ("none", "already_present"), ("move", "changed"), ("delete", "to_remove"),
])
def test_preview_tells_what_the_first_pass_will_do(world, change, field):
    plan, links, sync = world
    plan["a"] = _session(3)
    _release(links, sync, "a", plan["a"])
    _apply(plan, change)
    recorded, before = dict(links["a"]), _state(sync)
    diff = garmin_push.preview("u", sync, today=TODAY)
    assert len(getattr(diff, field)) == 1
    assert links["a"] == recorded and _state(sync) == before


@pytest.mark.parametrize("edited", [False, True])
def test_deletion_is_announced_as_verified_only_with_proof(world, edited):
    plan, links, sync = world
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    if edited:
        _user_edits(sync, workout_id, "steps")
    before = _state(sync)
    assert garmin_push.removal_verified("u", "a", lambda _, work: work(sync)) is not edited
    assert _state(sync) == before


# ---- direct routes --------------------------------------------------------------------------------


@pytest.fixture
def routes(world, monkeypatch):
    plan, links, sync = world
    monkeypatch.setattr(garmin_sync, "garmin_readonly", lambda: False)
    monkeypatch.setattr(garmin_sync, "_today", lambda: TODAY, raising=False)
    monkeypatch.setattr(routes_garmin, "garmin_readonly", lambda: False)
    monkeypatch.setattr(garmin_push, "sync_lock", lambda _: nullcontext(True))
    monkeypatch.setattr(garmin_push, "ownership_tokens", lambda _, ids: {
        link["workout_id"]: {link["managed_token"]} for link in links.values()
        if link.get("workout_id") in ids and link.get("managed_token")})
    monkeypatch.setattr(garmin_session, "run", lambda _, work: work(sync))
    app = FastAPI()
    app.include_router(routes_garmin.router)
    app.dependency_overrides[routes_garmin.current_user_id] = lambda: "u"
    client = TestClient(app, raise_server_exceptions=False)

    def body(workout_id):
        entry, = [w for w in sync.list_scheduled_workouts(date(2026, 11, 1), date(2026, 11, 30))
                  if w.workout_id == workout_id]
        return {"scheduled_workout_id": entry.scheduled_workout_id, "workout_id": workout_id,
                "date": entry.date.isoformat(), "sport": entry.sport, "title": entry.title}

    def move(workout_id, day, **extra):
        return client.post("/garmin/workouts/reschedule",
                           json={"workout": body(workout_id), "new_date": f"2026-11-{day:02d}", **extra})

    def delete(workout_id, **extra):
        return client.post("/garmin/deletions/apply", json={"workouts": [body(workout_id)], **extra})

    delete.client = client
    return plan, links, sync, move, delete


def test_the_direct_move_of_an_old_passo_workout_needs_no_confirmation(routes):
    plan, links, sync, move, _ = routes
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    response = move(workout_id, 5)
    assert response.status_code == 200 and response.json()["success"] is True
    assert _owned(links, sync) and links["a"]["garmin_date"] == date(2026, 11, 5)
    plan["a"] = _session(5)
    calls = _spy(sync)
    assert run(sync).failed == 0
    assert sync.client.calendar() == _expected(plan) and "upload_workout" not in calls


def test_the_direct_deletion_of_an_old_passo_workout_needs_no_confirmation(routes):
    plan, links, sync, _, delete = routes
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    response = delete(workout_id)
    assert response.status_code == 200 and response.json()["results"][0]["success"] is True
    assert sync.client.calendar() == []


@pytest.mark.parametrize("still_planned", [True, False])
@pytest.mark.parametrize("old", [True, False])
def test_the_direct_deletion_keeps_the_users_other_day_through_the_next_pass(routes, old, still_planned):
    plan, links, sync, _, delete = routes
    plan["a"] = _session(3)
    if old:
        _release(links, sync, "a", plan["a"])
    else:
        run(sync)
    workout_id = links["a"]["workout_id"]
    copy = sync.client.schedule_workout(workout_id, "2026-11-20")["workoutScheduleId"]
    [entry] = [w for w in sync.list_scheduled_workouts(date(2026, 11, 3), date(2026, 11, 3))]
    # Two entries now: the shared helper expects one.
    response = delete.client.post("/garmin/deletions/apply", json={"workouts": [{
        "scheduled_workout_id": entry.scheduled_workout_id, "workout_id": workout_id,
        "date": "2026-11-03", "sport": entry.sport, "title": entry.title}]})
    assert response.status_code == 200 and response.json()["results"][0]["success"] is True
    assert sync.client.schedule == {copy: (workout_id, "2026-11-20")} and workout_id in sync.client.workouts
    definition = dict(sync.client.workouts[workout_id])
    if not still_planned:
        del plan["a"]
    assert run(sync).failed == 0 and run(sync).failed == 0
    assert sync.client.schedule[copy] == (workout_id, "2026-11-20")
    assert sync.client.workouts[workout_id] == definition
    mine = [w for w, _ in sync.client.schedule.values() if w != workout_id]
    assert len(mine) == still_planned and bool(links) == still_planned


@pytest.mark.parametrize("action", ["move", "delete"])
def test_an_edited_old_workout_needs_the_usual_confirmation(routes, action):
    plan, links, sync, move, delete = routes
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    _user_edits(sync, workout_id, "steps")
    before = _state(sync)

    def call(**extra):
        return move(workout_id, 5, **extra) if action == "move" else delete(workout_id, **extra)

    refused = call()
    assert refused.status_code == 409 and refused.json()["category"] == "external_workout"
    assert [w["workout_id"] for w in refused.json()["workouts"]] == [workout_id]
    assert _state(sync) == before
    assert call(confirm_external_ids=[workout_id]).status_code == 200
    if action == "delete":
        assert run(sync).pushed == 1
        assert sync.client.calendar() == _expected(plan) and _owned(links, sync)


@pytest.mark.parametrize(("kind", "status"), [("net", 503), ("429", 429)])
def test_a_direct_route_that_cannot_verify_writes_nothing(routes, kind, status):
    plan, links, sync, _, delete = routes
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    before = _state(sync)
    restore = _fault(sync, "update_workout", kind)
    response = delete(workout_id)
    restore()
    assert _state(sync) == before and links["a"].get("legacy_check") is None
    if kind == "net":
        assert response.status_code == status and response.json()["category"] == "integration_unavailable"
    else:
        assert response.status_code >= 400
    assert delete(workout_id).status_code == 200 and sync.client.calendar() == []


def test_the_command_line_sync_tracks_the_move_of_an_old_workout(world, monkeypatch):
    plan, links, sync = world
    monkeypatch.setattr(garmin_sync, "garmin_readonly", lambda: False)
    monkeypatch.setattr(garmin_push, "sync_lock", lambda _: nullcontext(True))
    plan["a"] = _session(3)
    workout_id = _release(links, sync, "a", plan["a"])
    [entry] = sync.list_scheduled_workouts(date(2026, 11, 1), date(2026, 11, 30))
    change = ChangedSession(_session(5), entry, "a", "b")
    preview = service.PlanPreview(to_create=[], diff=None, sync=sync)
    # This path asks for the confirmation on every replacement, Passo's own included.
    [result] = service.apply_plan_sync(preview, [change], user_id="u", confirm_external_ids=[workout_id])
    assert result.success, result.error
    assert links["a"]["garmin_date"] == date(2026, 11, 5) and links["a"]["workout_id"] == workout_id
    assert _owned(links, sync) and sync.client.calendar() == [("2026-11-05", "Corsa facile")]


# ---- a replacement in progress --------------------------------------------------------------------


def _replacing(world, monkeypatch):
    """The new workout is on the calendar, the old one could not be taken off yet."""
    plan, links, sync = world
    plan["a"] = _session(3)
    run(sync)
    old = links["a"]["workout_id"]
    plan["a"] = _session(5, title="Corsa modificata")
    unschedule = sync.client.unschedule_workout
    restore = _fault(sync, "unschedule_workout", "net")
    run(sync)
    restore()
    assert sync.client.unschedule_workout == unschedule
    replacement = links["a"]["replacement"]
    assert links["a"]["workout_id"] == old and replacement["workout_id"] != old
    return plan, links, sync, replacement


def test_a_direct_move_waits_while_the_replacement_is_in_progress(world, monkeypatch):
    plan, links, sync, replacement = _replacing(world, monkeypatch)
    definition = sync.client.workouts[replacement["workout_id"]]
    assert marker_token(definition) == replacement["managed_token"]
    [entry] = [w for w in sync.list_scheduled_workouts(date(2026, 11, 1), date(2026, 11, 30))
               if w.workout_id == replacement["workout_id"]]
    with pytest.raises(GarminMutationError) as error:
        garmin_push.move_tracker("u", sync)(entry, definition, date(2026, 11, 8), None)
    assert error.value.category == "sync_running"


def test_the_token_of_a_replacement_in_progress_counts_as_ownership(local_links):  # noqa: F811
    session_id = "00000000-0000-0000-0000-000000000001"
    garmin_push._save_link("u", session_id, workout_id=11, managed_token="old",
                           replacement={"workout_id": 12, "managed_token": "new", "garmin_date": "2026-11-05"})
    garmin_push._save_link("other", session_id, workout_id=13,
                           replacement={"workout_id": 12, "managed_token": "theirs", "garmin_date": "2026-11-05"})
    assert garmin_push.ownership_tokens("u", {11, 12}) == {11: {"old"}, 12: {"new"}}
    assert garmin_push.ownership_tokens("u", {12}) == {12: {"new"}}
    assert garmin_push.ownership_tokens("u", {13}) == {}
