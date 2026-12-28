"""Regressions for acting on the Garmin calendar, reproduced the way production writes the data."""

import threading
import time
from contextlib import contextmanager
from datetime import timedelta
from http.client import RemoteDisconnected

import pytest
import requests
from urllib3.exceptions import MaxRetryError, NewConnectionError, ProtocolError

from training_plan import backfill, db, garmin_push, garmin_sync, history, plan_adaptation, plan_store, programs
from training_plan.api import jobs

from .test_garmin_linked import MOVE, Calendar, _adopted, cal  # noqa: F401
from .test_garmin_moves import local_links, writable  # noqa: F401
from .test_garmin_push import _fault, _http_error

_REAL_CALENDAR_CHANGED = programs.calendar_changed
_REAL_SYNC_LOCK = garmin_push.sync_lock


def _ids(response):
    return [w.get("passo_session_id") for w in response.json()["workouts"]]


def _garmin_activity(cal, activity_id, offset=0, sport="running", **extra):
    """A recorded activity, stored by the same import that runs in production."""
    item = {"activityId": activity_id, "startTimeLocal": f"{cal.day(offset).isoformat()} 07:00:00",
            "activityType": {"typeKey": sport}, "activityName": "Corsa", "distance": 8000, "duration": 2400, **extra}
    cal.sync.list_activities = lambda _start, _end: [garmin_sync._parse_activity_item(item)]
    report = backfill.backfill_garmin_activities("u", days=30, end=cal.today, sync=cal.sync)
    assert report.activities_written == 1 and not report.errors


def _refused_as_done(response):
    assert response.status_code == 409 and "svolta" in response.json()["message"], response.text


# ---- 1. a done session does not move, wherever the move comes from ----------------------------------


@pytest.mark.parametrize("source", ["garmin", "strava", "manual"])
def test_a_recorded_activity_holds_the_session_still_from_the_garmin_calendar(cal, source):
    session = cal.session(0)
    cal.push()
    if source == "garmin":
        _garmin_activity(cal, 9)
    else:
        history.save_activity("u", source, 9, cal.today, {"sport": "Run" if source == "strava" else "running"})
    before = dict(cal.sync.client.schedule)
    _refused_as_done(cal.move(cal.entry(0), 3))
    assert cal.sessions()[session["id"]] == cal.today.isoformat() and cal.sync.client.schedule == before


def test_a_recorded_activity_holds_the_session_still_from_the_plan(cal):
    session = cal.session(0)
    _garmin_activity(cal, 9)
    with pytest.raises(programs.PlanningError, match="svolta"):
        programs.update_session("u", session["id"], {"date": cal.day(3).isoformat()})
    assert cal.sessions()[session["id"]] == cal.today.isoformat()
    # Everything but the day can still change, and saving the same day is not a move.
    programs.update_session("u", session["id"], {"date": cal.today.isoformat(), "title": "Fatta bene"})


def test_one_activity_ticks_off_one_session_only(cal):
    first, second = cal.session(0), cal.session(0, title="Ripetute")
    _garmin_activity(cal, 9)
    with pytest.raises(programs.PlanningError, match="svolta"):
        programs.update_session("u", first["id"], {"date": cal.day(3).isoformat()})
    programs.update_session("u", second["id"], {"date": cal.day(3).isoformat()})
    assert cal.sessions() == {first["id"]: cal.today.isoformat(), second["id"]: cal.day(3).isoformat()}


@pytest.mark.parametrize("kind", ["cycling", "another_day"])
def test_an_activity_of_another_sport_or_day_ticks_nothing_off(cal, kind):
    session = cal.session(0)
    _garmin_activity(cal, 9, offset=0 if kind == "cycling" else -1,
                     sport="cycling" if kind == "cycling" else "running")
    programs.update_session("u", session["id"], {"date": cal.day(3).isoformat()})


def test_the_workout_of_the_watch_says_which_of_two_sessions_was_run(cal):
    first, second = cal.session(0), cal.session(0, title="Ripetute")
    cal.push()
    _garmin_activity(cal, 9, workoutId=cal.link(second)["workout_id"])
    programs.update_session("u", first["id"], {"date": cal.day(3).isoformat()})
    with pytest.raises(programs.PlanningError, match="svolta"):
        programs.update_session("u", second["id"], {"date": cal.day(3).isoformat()})
    # The screens read the same answer as the server.
    from training_plan.api import routes_energy
    cal.client.app.include_router(routes_energy.router)
    cal.client.app.dependency_overrides[routes_energy.current_user_id] = lambda: "u"
    response = cal.client.get("/activities", params={"start": cal.today.isoformat(), "end": cal.today.isoformat()})
    assert [a["plan_session_id"] for a in response.json()["activities"]] == [second["id"]], response.text


# ---- 2. a program that is off ------------------------------------------------------------------------


@pytest.mark.parametrize("offset", [-5, 2])
def test_a_session_of_a_program_that_is_off_does_not_move_from_the_garmin_calendar(cal, offset):
    session = cal.session(offset)
    cal.push(today=cal.day(min(offset, 0) - 2))
    entry = cal.entry(offset)
    db.set_plan_active("u", "running", False)
    before = dict(cal.sync.client.schedule)
    response = cal.move(entry, 4)
    assert response.status_code == 409 and "Riattiva il programma" in response.json()["message"], response.text
    assert cal.sessions()[session["id"]] == cal.day(offset).isoformat()
    assert cal.sync.client.schedule == before and cal.link(session)


# ---- 3. what the user confirmed is what happens ------------------------------------------------------


def _twin(cal, offset=2):
    """A session and, on Garmin, the same workout made by the user: a later push matches them."""
    session = cal.session(offset)
    payload = cal.sync.build_workout_payload(garmin_push._session_model(session))
    workout_id = cal.sync.client.upload_workout(payload)["workoutId"]
    cal.sync.client.schedule_workout(workout_id, cal.day(offset).isoformat())
    return session, workout_id


@pytest.mark.parametrize("action", ["delete", "move"])
def test_a_session_matched_after_the_question_is_asked_about_again(cal, action):
    session, workout_id = _twin(cal)
    entry = cal.entry(2)

    def act(**extra):
        if action == "delete":
            return cal.client.post("/garmin/deletions/apply", json={"workouts": [entry], **extra})
        return cal.client.post(MOVE, json={"workout": entry, "new_date": cal.day(4).isoformat(), **extra})

    response = act()
    assert response.status_code == 409 and _ids(response) == [None], response.text
    assert cal.push().adopted == 1  # while the question is open
    before = dict(cal.sync.client.schedule)
    response = act(confirm_external_ids=[workout_id])
    assert response.status_code == 409 and _ids(response) == [session["id"]], response.text
    assert cal.sessions() == {session["id"]: cal.day(2).isoformat()} and cal.sync.client.schedule == before
    response = act(confirm_external_ids=[workout_id], confirm_passo_session_ids=[session["id"]])
    assert response.status_code == 200, response.text
    assert cal.sessions() == ({} if action == "delete" else {session["id"]: cal.day(4).isoformat()})


@pytest.mark.parametrize("down", [False, True])
def test_a_deletion_that_does_not_name_the_session_keeps_it(cal, down):
    session = cal.session(2)
    cal.push()
    entry = cal.entry(2)
    before = dict(cal.sync.client.schedule)
    if down:
        from training_plan.api import garmin_session
        cal.down = garmin_session.GarminRequestFailed(503, "integration_unavailable", "Garmin non disponibile")
    response = cal.client.post("/garmin/deletions/apply", json={"workouts": [entry]})
    assert response.status_code == 409 and response.json()["category"] == "passo_session", response.text
    assert _ids(response) == [session["id"]] and response.json()["workouts"][0]["external"] is False
    assert cal.sessions() == {session["id"]: cal.day(2).isoformat()} and cal.sync.client.schedule == before


def test_the_link_is_read_under_the_lock(cal, monkeypatch):
    session, workout_id = _twin(cal)
    entry = cal.entry(2)
    pending = [True]

    @contextmanager
    def after_the_other_pass(_user):
        if pending:
            pending.clear()
            assert cal.push().adopted == 1  # the pass that held the lock finishes first
        yield True

    monkeypatch.setattr(garmin_push, "sync_lock", after_the_other_pass)
    response = cal.client.post("/garmin/deletions/apply",
                               json={"workouts": [entry], "confirm_external_ids": [workout_id]})
    assert response.status_code == 409 and _ids(response) == [session["id"]], response.text
    assert cal.sessions() and cal.days() == [2]


# ---- 4. a copy of the user on the day of a move that failed ------------------------------------------


def _failed_move(cal, kind):
    session = cal.session(2)
    cal.push()
    restore = _fault(cal.sync, "schedule_workout", kind)
    assert cal.move(cal.entry(2), 4).json()["garmin_pending"] is True
    restore()
    return session


@pytest.mark.parametrize("kind", ["429", "net"])
def test_deleting_a_copy_on_the_day_of_a_failed_move_keeps_the_session(cal, kind):
    session = _failed_move(cal, kind)
    copy = cal.copy(cal.entry(2), 4)
    response = cal.delete(copy)
    assert response.status_code == 200 and response.json()["results"][0]["passo_session_id"] is None, response.text
    assert cal.sessions() == {session["id"]: cal.day(4).isoformat()} and cal.days() == [2]
    cal.push()
    assert cal.days() == [4]


@pytest.mark.parametrize("then", ["push", "delete"])
def test_a_copy_made_after_a_refused_move_is_never_taken_for_ours(cal, then):
    session = _failed_move(cal, "429")
    copy = cal.copy(cal.entry(2), 4)
    if then == "push":
        cal.push()
        assert cal.days() == [4, 4] and cal.link(session)["scheduled_id"] != copy["scheduled_workout_id"]
    programs.delete_session("u", session["id"])
    cal.push()
    assert cal.sync.client.schedule == {
        copy["scheduled_workout_id"]: (copy["workout_id"], cal.day(4).isoformat())}


@pytest.mark.parametrize("kind", ["429", "net"])
def test_a_copy_already_on_the_day_is_not_taken_for_ours_after_a_failed_move(cal, kind):
    session = cal.session(2)
    cal.push()
    copy = cal.copy(cal.entry(2), 4)
    # From the plan: the Garmin calendar itself refuses a move onto a day that has the workout.
    programs.update_session("u", session["id"], {"date": cal.day(4).isoformat()})
    _break_schedule(cal, kind)
    cal.push()
    assert cal.days() == [4, 4] and cal.link(session)["scheduled_id"] != copy["scheduled_workout_id"]


def test_a_lost_answer_to_a_move_is_still_recovered(cal):
    session = _failed_move(cal, "lost")
    assert cal.days() == [2, 4]
    cal.push()
    assert cal.days() == [4] and cal.link(session)["status"] == "ok"
    cal.nothing_comes_back()


# ---- 5. moving a workout Passo matched but did not create --------------------------------------------


def _move_adopted(cal, session, workout_id, offset, entry=None):
    return cal.move(entry or cal.entry(2), offset, confirm_external_ids=[workout_id],
                    confirm_passo_session_ids=[session["id"]])


def _marked(cal):
    response = cal.client.get("/garmin/workouts", params={"start": cal.day(0).isoformat(),
                                                          "end": cal.day(60).isoformat()})
    return [w["passo_session_id"] for w in response.json()["workouts"]]


def test_an_adopted_workout_moved_beyond_the_window_keeps_its_link(cal):
    session, workout_id = _adopted(cal)
    response = _move_adopted(cal, session, workout_id, 35)
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.days() == [35] and _marked(cal) == [session["id"]]
    assert garmin_push.status("u")["sessions"] == []
    cal.nothing_comes_back()
    cal.push(today=cal.day(20))
    assert cal.days() == [35] and cal.sync.client.uploads == 1
    assert cal.link(session)["status"] == "adopted"


def test_an_adopted_workout_whose_content_differs_is_moved_not_duplicated(cal):
    session, workout_id = _adopted(cal)
    programs.update_session("u", session["id"], {"title": "Corsa rinominata"})
    response = _move_adopted(cal, session, workout_id, 4)
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.days() == [4] and cal.sync.client.uploads == 1
    cal.nothing_comes_back()


@pytest.mark.parametrize(("method", "kind"), [
    ("schedule_workout", "net"), ("schedule_workout", "429"), ("schedule_workout", "lost"),
    ("unschedule_workout", "net"),
])
@pytest.mark.parametrize("offset", [4, 35])
def test_a_failed_move_of_an_adopted_workout_never_duplicates_it(cal, method, kind, offset):
    session, workout_id = _adopted(cal)
    restore = _fault(cal.sync, method, kind)
    response = _move_adopted(cal, session, workout_id, offset)
    restore()
    assert response.status_code == 200 and response.json()["garmin_pending"] is True, response.text
    cal.push()
    cal.push()
    assert cal.sync.client.uploads == 1 and set(cal.sync.client.workouts) == {workout_id}
    assert cal.sessions()[session["id"]] == cal.day(offset).isoformat()
    assert cal.link(session)["workout_id"] == workout_id
    if method == "schedule_workout" and kind != "lost":
        # Nothing arrived: the user is told, and asking again completes it.
        assert cal.days() == [2] and cal.link(session)["status"] == "failed"
        response = _move_adopted(cal, session, workout_id, offset)
        assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
        assert cal.days() == [offset]
    else:
        assert cal.days() == [offset] and cal.link(session)["status"] == "adopted"
    cal.nothing_comes_back()


# ---- 6. one pass to Garmin for one action ------------------------------------------------------------


@pytest.mark.parametrize("action", ["move", "delete"])
def test_one_action_runs_one_pass_and_the_next_one_is_not_refused(cal, monkeypatch, action):
    cal.session(2), cal.session(3, title="Lungo")
    cal.push()
    # The real notification and the real lock, as in production.
    monkeypatch.setattr(programs, "calendar_changed", _REAL_CALENDAR_CHANGED)
    monkeypatch.setattr(garmin_push, "sync_lock", _REAL_SYNC_LOCK)
    monkeypatch.setattr(jobs, "check_connection", lambda _: True)
    monkeypatch.setattr(jobs, "garmin_readonly", lambda: False)
    passes, run = [], cal.run

    def counted(user_id, work):
        passes.append(user_id)
        return run(user_id, work)

    from training_plan.api import garmin_session
    monkeypatch.setattr(garmin_session, "run", counted)
    first, second = cal.entry(2), cal.entry(3)
    act = (lambda e, n: cal.move(e, n)) if action == "move" else (lambda e, n: cal.delete(e))
    try:
        assert act(first, 5).status_code == 200
        assert not jobs.job_store.running("u")
        response = act(second, 6)
        assert response.status_code == 200, response.text
    finally:
        deadline = time.monotonic() + 15
        while jobs.job_store.running("u") and time.monotonic() < deadline:
            time.sleep(0.05)
    assert len(passes) == 2 and garmin_push.status("u")["run_error"] is None


# ---- 7. a workout that is gone from Garmin -----------------------------------------------------------


@pytest.mark.parametrize("kind", ["passo", "adopted", "external"])
def test_a_workout_gone_from_garmin_cannot_be_moved(cal, kind):
    if kind == "adopted":
        session, _ = _adopted(cal)
        entry = cal.entry(2)
    elif kind == "external":
        session, entry = cal.session(2, title="Altra"), cal.external(3)
    else:
        session = cal.session(2)
        cal.push()
        entry = cal.entry(2)
    cal.sync.client.delete_workout(entry["workout_id"])
    response = cal.move(entry, 4)
    assert response.status_code == 409 and response.json()["category"] == "workout_changed", response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.sync.client.schedule == {}


# ---- 8. several entries of one workout ---------------------------------------------------------------


def test_two_entries_of_one_external_workout_are_confirmed_with_one_id(cal):
    first = cal.external(2)
    second = cal.copy(first, 5)
    response = cal.delete(first, second)
    assert [w["workout_id"] for w in response.json()["workouts"]] == [first["workout_id"]] * 2, response.text
    response = cal.delete(first, second, confirm_external_ids=[first["workout_id"]])
    assert response.status_code == 200 and cal.sync.client.schedule == {}, response.text


# ---- 4. certainly not sent, or unknown ---------------------------------------------------------------

# Garmin did nothing: no entry can be ours afterwards.
CERTAIN = ["refused", "400", "401", "429"]
# It may have done it: only an entry that was not there before the call can be ours.
UNCERTAIN = ["net", "500"]


def _wrapped(inner, outer=requests.ConnectionError):
    return outer(inner)


@pytest.mark.parametrize(("error", "certain"), [
    (_wrapped(MaxRetryError(None, "/", NewConnectionError(None, "refused"))), True),
    (requests.ConnectTimeout("connect timed out"), True),
    (_http_error(400), True), (_http_error(401), True), (_http_error(404), True), (_http_error(429), True),
    (garmin_sync.GarminRateLimitError("429"), True),
    (requests.ReadTimeout("read timed out"), False),
    (_wrapped(ProtocolError("Connection aborted.", RemoteDisconnected("closed"))), False),
    (requests.ConnectionError("offline"), False),
    (_http_error(408), False), (_http_error(500), False), (_http_error(503), False),
    (TimeoutError("lost"), False), (RuntimeError("?"), False),
])
def test_which_failures_prove_that_nothing_was_done(error, certain):
    assert garmin_sync.certainly_not_sent(error) is certain


def _break_schedule(cal, kind):
    restore = _fault(cal.sync, "schedule_workout", kind)
    try:
        cal.push()
    except requests.HTTPError:
        pass
    except Exception as exc:  # a refused token stops the pass
        assert garmin_sync.provider_http_status(exc) == 401
    finally:
        restore()


def _only(cal, copy):
    assert cal.sync.client.schedule == {
        copy["scheduled_workout_id"]: (copy["workout_id"], copy["date"])}, cal.sync.client.schedule


@pytest.mark.parametrize("via", ["garmin", "plan"])
@pytest.mark.parametrize("kind", CERTAIN)
def test_after_a_move_that_was_not_sent_no_entry_on_that_day_is_ours(cal, via, kind):
    session = cal.session(2)
    cal.push()
    if via == "garmin":
        restore = _fault(cal.sync, "schedule_workout", kind)
        cal.move(cal.entry(2), 4)
        restore()
    else:
        programs.update_session("u", session["id"], {"date": cal.day(4).isoformat()})
        _break_schedule(cal, kind)
    copy = cal.copy(cal.entry(2), 4)
    programs.delete_session("u", session["id"])
    cal.push()
    _only(cal, copy)


def _copy_after_the_calendar_is_read(cal, entry, offset):
    """The user adds a copy while the pass is running: after it read the calendar, before it writes."""
    listed, schedule, made = cal.sync.list_scheduled_workouts, cal.sync.client.schedule_workout, []

    def read(start, end):
        entries = listed(start, end)
        if not made:
            cal.sync.list_scheduled_workouts = listed
            added = schedule(entry["workout_id"], cal.day(offset).isoformat())["workoutScheduleId"]
            made.append(cal.entry(scheduled_id=added))
            cal.sync.list_scheduled_workouts = read
        return entries

    cal.sync.list_scheduled_workouts = read

    def done():
        cal.sync.list_scheduled_workouts = listed
        return made[0]
    return done


@pytest.mark.parametrize("kind", UNCERTAIN)
def test_a_copy_that_was_there_before_the_call_is_never_ours(cal, kind):
    session = cal.session(2)
    cal.push()
    entry = cal.entry(2)
    programs.update_session("u", session["id"], {"date": cal.day(4).isoformat()})
    done = _copy_after_the_calendar_is_read(cal, entry, 4)
    _break_schedule(cal, kind)
    copy = done()
    cal.push()
    assert cal.days() == [4, 4], cal.days()
    assert cal.link(session)["scheduled_id"] != copy["scheduled_workout_id"]
    programs.delete_session("u", session["id"])
    cal.push()
    _only(cal, copy)


def _schedule_by_hand(cal, workout_id, offset):
    scheduled_id = cal.sync.client.schedule_workout(workout_id, cal.day(offset).isoformat())["workoutScheduleId"]
    return cal.entry(scheduled_id=scheduled_id)


@pytest.mark.parametrize("then", ["push", "delete"])
@pytest.mark.parametrize("kind", CERTAIN)
def test_an_upload_never_scheduled_does_not_claim_the_users_entry_of_that_day(cal, kind, then):
    session = cal.session(2)
    _break_schedule(cal, kind)
    workout_id, = cal.sync.client.workouts  # uploaded, never put on the calendar
    copy = _schedule_by_hand(cal, workout_id, 2)
    if then == "push":
        cal.push()
        assert cal.days() == [2, 2] and cal.link(session)["workout_id"] != workout_id
    programs.delete_session("u", session["id"])
    cal.push()
    _only(cal, copy)


@pytest.mark.parametrize("then", ["push", "delete"])
@pytest.mark.parametrize("kind", CERTAIN)
def test_a_replacement_never_scheduled_does_not_claim_the_users_entry_of_that_day(cal, kind, then):
    session = cal.session(2)
    cal.push()
    old, = cal.sync.client.workouts
    programs.update_session("u", session["id"], {"title": "Corsa rinominata"})
    _break_schedule(cal, kind)
    new, = set(cal.sync.client.workouts) - {old}
    copy = _schedule_by_hand(cal, new, 2)
    if then == "push":
        cal.push()
        assert cal.days() == [2, 2] and cal.link(session)["workout_id"] not in (old, new)
    programs.delete_session("u", session["id"])
    cal.push()
    _only(cal, copy)


@pytest.mark.parametrize("kind", UNCERTAIN)
def test_an_upload_whose_scheduling_may_have_arrived_is_still_recognised(cal, kind):
    session = cal.session(2)
    restore = _fault(cal.sync, "schedule_workout", "lost")
    cal.push()
    restore()
    cal.push()
    assert cal.days() == [2] and cal.sync.client.uploads == 1 and cal.link(session)["status"] == "ok"


@pytest.mark.parametrize("moved", [False, True], ids=["create", "move"])
def test_a_read_refused_after_the_write_does_not_make_the_write_unsent(cal, moved):
    """Garmin gave no calendar ID, and the read that looks for it cannot even connect."""
    session = cal.session(2)
    if moved:
        cal.push()
        programs.update_session("u", session["id"], {"date": cal.day(4).isoformat()})
    day = 4 if moved else 2
    schedule, listed = cal.sync.client.schedule_workout, cal.sync.list_scheduled_workouts
    written = []

    def without_id(workout_id, date):
        schedule(workout_id, date)
        written.append(1)
        return {}

    def refused(start, end):
        if written:
            raise requests.ConnectionError(MaxRetryError(None, "/", NewConnectionError(None, "refused")))
        return listed(start, end)

    cal.sync.client.schedule_workout, cal.sync.list_scheduled_workouts = without_id, refused
    cal.push()
    cal.sync.client.schedule_workout, cal.sync.list_scheduled_workouts = schedule, listed
    cal.push()
    assert cal.days() == [day] and cal.sync.client.uploads == 1 and cal.link(session)["status"] == "ok"


# ---- 2. a program switched off while the request runs ------------------------------------------------


def _switched_off_meanwhile(cal, monkeypatch, plan="running"):
    """After every check made so far, before anything is saved."""
    claim = garmin_push.claim_legacy

    def then_off(*args, **kwargs):
        claim(*args, **kwargs)
        db.set_plan_active("u", plan, False)

    monkeypatch.setattr(garmin_push, "claim_legacy", then_off)


def _refused_as_off(response):
    assert response.status_code == 409 and "Riattiva il programma" in response.json()["message"], response.text


@pytest.mark.parametrize("kind", ["passo", "adopted"])
@pytest.mark.parametrize("action", ["move", "delete"])
def test_a_program_switched_off_during_the_request_keeps_session_and_workout(cal, monkeypatch, action, kind):
    if kind == "adopted":
        session, workout_id = _adopted(cal)
    else:
        session = cal.session(2)
        cal.push()
    entry = cal.entry(2)
    before, link = dict(cal.sync.client.schedule), cal.link(session)
    _switched_off_meanwhile(cal, monkeypatch)
    extra = {"confirm_passo_session_ids": [session["id"]],
             "confirm_external_ids": [workout_id] if kind == "adopted" else []}
    if action == "move":
        response = cal.move(entry, 4, **extra)
    else:
        response = cal.client.post("/garmin/deletions/apply", json={"workouts": [entry], **extra})
    _refused_as_off(response)
    assert cal.sessions() == {session["id"]: cal.day(2).isoformat()} and cal.sync.client.schedule == before
    assert cal.link(session) == link  # nothing was marked for removal


@pytest.mark.parametrize("down", [False, True])
def test_a_deletion_of_two_is_refused_whole_when_one_program_is_off(cal, monkeypatch, down):
    db.ensure_plan("u", plan_id="bici", name="bici")
    first = cal.session(2)
    second = plan_store.create_session(
        "u", {"date": cal.day(3).isoformat(), "sport": "running", "title": "Lungo", "steps": []},
        origin="import", plan_id="bici")
    cal.push()
    entries, before = [cal.entry(2), cal.entry(3)], dict(cal.sync.client.schedule)
    if down:
        from training_plan.api import garmin_session
        db.set_plan_active("u", "bici", False)
        cal.down = garmin_session.GarminRequestFailed(503, "integration_unavailable", "Garmin non disponibile")
    else:
        _switched_off_meanwhile(cal, monkeypatch, "bici")
    _refused_as_off(cal.delete(*entries))
    assert set(cal.sessions()) == {first["id"], second["id"]} and cal.sync.client.schedule == before
    assert not cal.link(first)["removal_started"]


def test_a_session_of_a_program_that_is_off_can_still_be_deleted_from_the_plan(cal):
    session = cal.session(2)
    db.set_plan_active("u", "running", False)
    programs.delete_session("u", session["id"])
    assert cal.sessions() == {}


def _while_it_is_being_switched_off(cal, write):
    """Another transaction holds the program row: `write` has to wait for it and see the result."""
    outcome = []

    def run():
        try:
            write()
            outcome.append(None)
        except Exception as exc:
            outcome.append(exc)

    worker = threading.Thread(target=run)
    with cal.connect() as conn, conn.transaction():
        conn.execute("UPDATE user_training_plan SET is_active=FALSE WHERE user_id='u' AND id='running'")
        worker.start()
        worker.join(1.5)
        assert worker.is_alive(), f"did not wait for the program row: {outcome}"
    worker.join(15)
    assert not worker.is_alive()
    return outcome[0]


@pytest.mark.parametrize("write", ["move", "delete"])
def test_the_program_row_is_locked_by_the_write_itself(cal, write):
    session = cal.session(2)
    act = {"move": lambda: programs.update_session("u", session["id"], {"date": cal.day(4).isoformat()},
                                                   require_active=True),
           "delete": lambda: programs.delete_sessions("u", [session["id"]], require_active=True)}[write]
    error = _while_it_is_being_switched_off(cal, act)
    assert isinstance(error, programs.PlanningError) and "Riattiva" in str(error), error
    assert cal.sessions() == {session["id"]: cal.day(2).isoformat()}


def test_an_adaptation_waits_for_the_program_being_switched_off(cal):
    session = cal.session(2)
    content = plan_adaptation._content(session)
    ops = {"updates": [{"id": session["id"], "content": {**content, "date": cal.day(4).isoformat()}}]}
    inverse = {"updates": [{"id": session["id"], "content": content}]}
    error = _while_it_is_being_switched_off(cal, lambda: plan_adaptation._apply("u", ops, inverse, cal.today))
    assert isinstance(error, plan_store.PlanChanged), error
    assert cal.sessions() == {session["id"]: cal.day(2).isoformat()}


# ---- 5. a confirmed move ends when the old entry is off ----------------------------------------------


def _half_moved(cal, kind, offset):
    """The user's workout: the new day is on Garmin, the old one would not come off."""
    session, workout_id = _adopted(cal)
    other = cal.copy(cal.entry(2), 9)  # the user's own, which nothing may touch
    old = cal.entry(2)
    restore = _fault(cal.sync, "unschedule_workout", kind)
    response = _move_adopted(cal, session, workout_id, offset, entry=old)
    assert response.status_code == 200 and response.json()["garmin_pending"] is True, response.text
    return session, workout_id, old, other, restore


def _pushed_despite_a_failure(cal):
    try:
        cal.push()
    except Exception as exc:  # a refused token stops the pass
        assert garmin_sync.provider_http_status(exc) == 401


@pytest.mark.parametrize("kind", ["net", "429", "500", "refused", "401"])
@pytest.mark.parametrize("offset", [4, 35])
def test_the_next_pushes_take_the_old_day_off(cal, kind, offset):
    session, _, old, other, restore = _half_moved(cal, kind, offset)
    _pushed_despite_a_failure(cal)  # still failing: nothing is settled
    link = cal.link(session)
    assert link["move_date"] == cal.day(offset) and link["scheduled_id"] == old["scheduled_workout_id"]
    assert link["move_scheduled_id"] and link["status"] != "adopted"
    assert garmin_push.status("u")["counts"]["ok"] == 0
    restore()
    cal.push()
    assert cal.days() == sorted([offset, 9]) and other["scheduled_workout_id"] in cal.sync.client.schedule
    link = cal.link(session)
    assert (link["status"], link["move_date"], link["garmin_date"]) == ("adopted", None, cal.day(offset))
    assert cal.sync.client.uploads == 1
    cal.nothing_comes_back()


@pytest.mark.parametrize("then", ["deleted", "moved_on", "moved_back"])
def test_a_session_changed_while_the_old_day_is_still_there(cal, then):
    session, workout_id, old, other, restore = _half_moved(cal, "net", 4)
    restore()
    if then == "deleted":
        programs.delete_session("u", session["id"])
    else:
        day = 6 if then == "moved_on" else 2
        programs.update_session("u", session["id"], {"date": cal.day(day).isoformat()})
    new = cal.entry(4)
    for _ in range(3):
        cal.push()
    schedule = cal.sync.client.schedule
    assert old["scheduled_workout_id"] not in schedule  # the confirmed move is completed
    assert {new["scheduled_workout_id"], other["scheduled_workout_id"]} <= set(schedule)
    ours = [w for w, _ in schedule.values() if w != workout_id]
    assert len(ours) == (0 if then == "deleted" else 1) and len(schedule) == 2 + len(ours)
    cal.nothing_comes_back()


@pytest.mark.parametrize("which", ["old", "new"])
def test_another_move_waits_for_the_unfinished_one(cal, which):
    session, workout_id, old, _, restore = _half_moved(cal, "net", 4)
    restore()
    entry = old if which == "old" else cal.entry(4)
    before = dict(cal.sync.client.schedule)
    response = _move_adopted(cal, session, workout_id, 6, entry=entry)
    assert response.status_code == 409 and response.json()["category"] == "sync_running", response.text
    assert cal.sessions()[session["id"]] == cal.day(4).isoformat() and cal.sync.client.schedule == before
    cal.push()
    response = _move_adopted(cal, session, workout_id, 6, entry=cal.entry(4))
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.days() == [6, 9]


def test_asking_the_same_move_again_completes_it(cal):
    session, workout_id, old, _, restore = _half_moved(cal, "net", 4)
    restore()
    response = _move_adopted(cal, session, workout_id, 4, entry=old)
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.days() == [4, 9]
    cal.nothing_comes_back()


def test_an_old_entry_the_user_has_since_put_elsewhere_stays(cal):
    session, workout_id, old, _, restore = _half_moved(cal, "net", 4)
    restore()
    cal.sync.client.schedule[old["scheduled_workout_id"]] = (workout_id, cal.day(12).isoformat())
    cal.push()
    assert cal.days() == [4, 9, 12] and cal.link(session)["status"] == "adopted"


@pytest.mark.parametrize("chosen", ["new", "old", "both"])
def test_deleting_entries_of_an_unfinished_move(cal, chosen):
    session, workout_id, old, other, restore = _half_moved(cal, "net", 4)
    restore()
    entries = {"new": [cal.entry(4)], "old": [old], "both": [old, cal.entry(4)]}[chosen]
    response = cal.delete(*entries, confirm_external_ids=[workout_id])
    assert response.status_code == 200, response.text
    cal.push()
    # Deleting the old entry completes the move by hand, and the new one is the user's to keep.
    assert cal.days() == ([4, 9] if chosen == "old" else [9]) and cal.sessions() == {}
    assert other["scheduled_workout_id"] in cal.sync.client.schedule and not cal.link(session)


# ---- a copy added while the pass is running ----------------------------------------------------------


@pytest.mark.parametrize("change", ["deleted", "replaced", "program_off"])
def test_the_library_workout_stays_if_the_user_scheduled_it_during_the_pass(cal, change):
    """Deleting it would take the new entry along: the pass looks again just before."""
    session = cal.session(2)
    cal.push()
    entry = cal.entry(2)
    if change == "deleted":
        programs.delete_session("u", session["id"])
    elif change == "replaced":
        programs.update_session("u", session["id"], {"title": "Corsa rinominata"})
    else:
        db.set_plan_active("u", "running", False)
    done = _copy_after_the_calendar_is_read(cal, entry, 9)
    cal.push()
    copy = done()
    assert cal.sync.client.schedule.get(copy["scheduled_workout_id"]) == (copy["workout_id"], copy["date"])
    assert entry["scheduled_workout_id"] not in cal.sync.client.schedule


def test_a_direct_deletion_keeps_the_workout_scheduled_while_it_ran(cal):
    entry = cal.external(2)
    unschedule, schedule, made = cal.sync.client.unschedule_workout, cal.sync.client.schedule_workout, []

    def and_the_user_adds_one(scheduled_id):
        unschedule(scheduled_id)
        made.append(schedule(entry["workout_id"], cal.day(9).isoformat())["workoutScheduleId"])

    cal.sync.client.unschedule_workout = and_the_user_adds_one
    response = cal.delete(entry, confirm_external_ids=[entry["workout_id"]])
    assert response.status_code == 200 and response.json()["results"][0]["success"], response.text
    assert cal.sync.client.schedule == {made[0]: (entry["workout_id"], cal.day(9).isoformat())}
