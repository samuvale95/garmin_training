"""Acting on a Passo workout from the Garmin calendar changes the session in the database first."""

from contextlib import nullcontext
from datetime import timedelta

import pytest
import requests
from fastapi import FastAPI
from fastapi.testclient import TestClient

from training_plan import db, garmin_push, garmin_sync, plan_store, programs
from training_plan.api import garmin_session, routes_garmin
from training_plan.api.app import _garmin_error_handler

from .test_garmin_moves import local_links, writable  # noqa: F401
from .test_garmin_push import FakeSync, _fault

MOVE = "/garmin/workouts/reschedule"
DELETE = "/garmin/deletions/apply"
_LINKED = garmin_push.linked_sessions


class Calendar:
    """One user, their sessions in PostgreSQL and an in-memory Garmin."""

    def __init__(self, monkeypatch, connect):
        self.connect = connect
        self.sync = FakeSync()
        self.sync.login = lambda: None
        self.today = programs._today()
        self.down = None
        self.locked = False
        self.changed = []
        db.ensure_plan("u", plan_id="running", name="running")
        monkeypatch.setattr(programs, "calendar_changed", self.changed.append)
        monkeypatch.setattr(garmin_push, "sync_lock", lambda _: nullcontext(not self.locked))
        monkeypatch.setattr(garmin_session, "run", self.run)
        app = FastAPI()
        app.include_router(routes_garmin.router)
        app.add_exception_handler(garmin_sync.GarminSyncError, _garmin_error_handler)
        app.dependency_overrides[routes_garmin.current_user_id] = lambda: "u"
        self.client = TestClient(app)

    def run(self, _user, work):
        if self.down:
            raise self.down
        return work(self.sync)

    def day(self, offset):
        return self.today + timedelta(days=offset)

    def session(self, offset, title="Corsa facile", **extra):
        return plan_store.create_session(
            "u", {"date": self.day(offset).isoformat(), "sport": "running", "title": title, "steps": [], **extra},
            origin="import", plan_id="running")

    def sessions(self):
        return {s["id"]: s["date"] for s in plan_store.list_sessions("u")}

    def push(self, today=None):
        return garmin_push.reconcile("u", self.sync, today=today or self.today)

    def days(self):
        return sorted((day - self.today).days for day in
                      (self.day(0).fromisoformat(d) for _, d in self.sync.client.schedule.values()))

    def link(self, session):
        return garmin_push._fresh_link("u", session["id"])

    def entry(self, offset=None, *, scheduled_id=None):
        for entry in self.sync.list_scheduled_workouts(self.day(-400), self.day(400)):
            if scheduled_id == entry.scheduled_workout_id or (scheduled_id is None and entry.date == self.day(offset)):
                return {"scheduled_workout_id": entry.scheduled_workout_id, "workout_id": entry.workout_id,
                        "date": entry.date.isoformat(), "sport": entry.sport, "title": entry.title}
        raise AssertionError("nessuna voce Garmin")

    def move(self, entry, offset, **extra):
        return self.client.post(MOVE, json={"workout": entry, "new_date": self.day(offset).isoformat(), **extra})

    def delete(self, *entries, **extra):
        # The screen names the sessions it shows as linked, so the confirmation covers them.
        shown = _LINKED("u", [garmin_sync.ScheduledWorkout(**{**e, "date": self.day(0).fromisoformat(e["date"])})
                              for e in entries])
        extra.setdefault("confirm_passo_session_ids", list(shown.values()))
        return self.client.post(DELETE, json={"workouts": list(entries), **extra})

    def external(self, offset, title="Uscita del club"):
        workout_id = self.sync.client.upload_workout(
            {"workoutName": title, "description": "", "sportType": {"sportTypeKey": "running"}})["workoutId"]
        scheduled_id = self.sync.client.schedule_workout(workout_id, self.day(offset).isoformat())["workoutScheduleId"]
        return self.entry(scheduled_id=scheduled_id)

    def copy(self, entry, offset):
        scheduled_id = self.sync.client.schedule_workout(entry["workout_id"], self.day(offset).isoformat())
        return self.entry(scheduled_id=scheduled_id["workoutScheduleId"])

    def nothing_comes_back(self):
        """A full push afterwards leaves calendar and database as they are."""
        schedule, sessions = dict(self.sync.client.schedule), self.sessions()
        report = self.push()
        assert (report.pushed, report.deleted, report.failed) == (0, 0, 0)
        assert self.sync.client.schedule == schedule and self.sessions() == sessions


@pytest.fixture
def cal(local_links, writable, monkeypatch):  # noqa: F811
    return Calendar(monkeypatch, local_links)


# ---- moving ----------------------------------------------------------------------------------------


def test_moving_a_passo_workout_moves_the_session_and_garmin_follows(cal):
    session = cal.session(2)
    cal.push()
    response = cal.move(cal.entry(2), 4)
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["success"], body["passo_session_id"], body["garmin_pending"]) == (True, session["id"], False)
    assert cal.sessions() == {session["id"]: cal.day(4).isoformat()}
    assert cal.days() == [4] and cal.sync.client.uploads == 1
    assert cal.changed == []  # this action sends to Garmin itself
    cal.nothing_comes_back()


def test_a_missed_session_is_recovered_without_leaving_the_old_day_behind(cal):
    session = cal.session(-10)
    cal.push(today=cal.day(-12))
    response = cal.move(cal.entry(-10), 1)
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.sessions()[session["id"]] == cal.day(1).isoformat()
    assert cal.days() == [1]
    cal.nothing_comes_back()


@pytest.mark.parametrize("offset", [-1, -5])
def test_a_passo_workout_cannot_be_moved_into_the_past(cal, offset):
    session = cal.session(2)
    cal.push()
    before = dict(cal.sync.client.schedule)
    response = cal.move(cal.entry(2), offset)
    assert response.status_code == 422 and response.json()["category"] == "validation_failed", response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat()
    assert cal.sync.client.schedule == before and cal.changed == []


def test_a_done_session_does_not_move(cal):
    session = cal.session(0)
    cal.push()
    with cal.connect() as conn:
        conn.execute("""INSERT INTO activity(user_id, source, activity_id, day, summary)
                        VALUES('u','garmin',9,%s,jsonb_build_object('plan_session_id',%s::text))""",
                     [cal.today, session["id"]])
    before = dict(cal.sync.client.schedule)
    response = cal.move(cal.entry(0), 3)
    assert response.status_code == 409 and "svolta" in response.json()["message"], response.text
    assert cal.sessions()[session["id"]] == cal.today.isoformat() and cal.sync.client.schedule == before


def test_the_conflicts_of_a_move_from_the_plan_apply_here_too(cal):
    session = cal.session(2)
    cal.push()
    weekdays = [n for n in range(7) if n != cal.day(4).weekday()]
    programs.save_constraints("u", {"available_days": weekdays, "expected_revision": 0})
    before = dict(cal.sync.client.schedule)
    response = cal.move(cal.entry(2), 4)
    assert response.status_code == 409 and response.json()["details"] == ["Giorno non disponibile"], response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.sync.client.schedule == before


@pytest.mark.parametrize(("method", "kind"), [
    ("schedule_workout", "net"), ("schedule_workout", "lost"), ("unschedule_workout", "net"),
    ("unschedule_workout", "429"),
])
def test_a_garmin_failure_after_the_database_write_is_completed_by_the_push(cal, method, kind):
    session = cal.session(2)
    cal.push()
    restore = _fault(cal.sync, method, kind)
    response = cal.move(cal.entry(2), 4)
    restore()
    assert response.status_code == 200, response.text
    assert (response.json()["success"], response.json()["garmin_pending"]) == (True, True)
    assert "Garmin da aggiornare" in response.json()["warning"]
    assert cal.sessions()[session["id"]] == cal.day(4).isoformat()
    assert garmin_push.status("u")["counts"]["ok"] == 0
    cal.push()
    assert cal.days() == [4] and garmin_push.status("u")["counts"]["ok"] == 1
    cal.nothing_comes_back()


@pytest.mark.parametrize("error", [
    garmin_session.GarminRequestFailed(503, "integration_unavailable", "Garmin non disponibile"),
    garmin_session.GarminReconnectRequired(),
    garmin_sync.GarminRateLimitError("429", retry_after_seconds=60),
])
@pytest.mark.parametrize("start", [-10, 2])
def test_with_garmin_unreachable_the_move_stays_in_passo_and_is_sent_later(cal, error, start):
    session = cal.session(start)
    cal.push(today=cal.day(min(start, 0) - 2))
    entry = cal.entry(start)
    cal.down = error
    response = cal.move(entry, 4)
    assert response.status_code == 200 and response.json()["garmin_pending"] is True, response.text
    assert cal.sessions()[session["id"]] == cal.day(4).isoformat()
    cal.down = None
    cal.push()
    assert cal.days() == [4]
    cal.nothing_comes_back()


def test_a_second_move_while_the_first_is_pending_converges_on_the_last_day(cal):
    session = cal.session(2)
    cal.push()
    restore = _fault(cal.sync, "unschedule_workout", "net")
    cal.move(cal.entry(2), 4)
    restore()
    response = cal.move(cal.entry(2), 6)
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.sessions()[session["id"]] == cal.day(6).isoformat() and cal.days() == [6]
    cal.nothing_comes_back()


def test_a_move_beyond_the_push_window_leaves_no_old_day_on_garmin(cal):
    session = cal.session(2)
    cal.push()
    response = cal.move(cal.entry(2), 60)
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.sessions()[session["id"]] == cal.day(60).isoformat() and cal.days() == []
    cal.nothing_comes_back()
    cal.push(today=cal.day(50))
    assert cal.days() == [60]


def test_a_copy_of_the_user_on_the_new_day_is_never_claimed(cal):
    session = cal.session(2)
    cal.push()
    copy = cal.copy(cal.entry(2), 4)
    before = dict(cal.sync.client.schedule)
    response = cal.move(cal.entry(2), 4)
    assert response.status_code == 409 and response.json()["category"] == "workout_changed", response.text
    assert cal.sync.client.schedule == before and cal.sessions()[session["id"]] == cal.day(2).isoformat()
    # From the plan the day changes anyway: the push adds Passo's entry beside the user's.
    programs.update_session("u", session["id"], {"date": cal.day(4).isoformat()})
    cal.push()
    assert cal.days() == [4, 4]
    assert cal.link(session)["scheduled_id"] != copy["scheduled_workout_id"]
    assert cal.delete(cal.entry(scheduled_id=cal.link(session)["scheduled_id"])).status_code == 200
    assert cal.sync.client.schedule == {
        copy["scheduled_workout_id"]: (copy["workout_id"], cal.day(4).isoformat())}


def test_moving_a_copy_of_the_user_leaves_the_session_alone(cal):
    session = cal.session(2)
    cal.push()
    copy = cal.copy(cal.entry(2), 8)
    response = cal.move(copy, 9)
    assert response.status_code == 200 and response.json()["passo_session_id"] is None, response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.days() == [2, 9]


def test_a_stale_view_of_the_calendar_changes_nothing(cal):
    session = cal.session(2)
    cal.push()
    stale = cal.entry(2)
    cal.sync.client.schedule.clear()
    response = cal.move(stale, 4)
    assert response.status_code == 409 and response.json()["category"] == "workout_changed", response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat()


def test_a_busy_sync_writes_nothing(cal):
    session = cal.session(2)
    cal.push()
    cal.locked = True
    for response in (cal.move(cal.entry(2), 4), cal.delete(cal.entry(2))):
        assert response.status_code == 409 and response.json()["category"] == "sync_running", response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.days() == [2]


def test_read_only_mode_still_refuses(cal, monkeypatch):
    session = cal.session(2)
    cal.push()
    entry = cal.entry(2)
    monkeypatch.setattr(routes_garmin, "garmin_readonly", lambda: True)
    for response in (cal.move(entry, 4), cal.delete(entry)):
        assert response.status_code == 409 and response.json()["category"] == "read_only"
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.days() == [2]


# ---- deleting --------------------------------------------------------------------------------------


@pytest.mark.parametrize("start", [-10, 0, 2])
def test_deleting_a_passo_workout_removes_the_session_and_the_garmin_entry(cal, start):
    session = cal.session(start)
    cal.push(today=cal.day(min(start, 0) - 2))
    response = cal.delete(cal.entry(start))
    assert response.status_code == 200, response.text
    [result] = response.json()["results"]
    assert (result["success"], result["passo_session_id"], result["garmin_pending"]) == (True, session["id"], False)
    assert cal.sessions() == {} and cal.sync.client.schedule == {} and cal.sync.client.workouts == {}
    assert garmin_push._links("u") == {}
    cal.nothing_comes_back()


@pytest.mark.parametrize("start", [-10, 2])
@pytest.mark.parametrize("failure", ["down", "unschedule_workout", "delete_workout"])
def test_a_deletion_garmin_does_not_confirm_is_completed_by_the_push(cal, start, failure):
    cal.session(start)
    cal.push(today=cal.day(min(start, 0) - 2))
    entry = cal.entry(start)
    restore = None
    if failure == "down":
        cal.down = garmin_session.GarminRequestFailed(503, "integration_unavailable", "Garmin non disponibile")
    else:
        restore = _fault(cal.sync, failure, "net")
    response = cal.delete(entry)
    assert response.status_code == 200, response.text
    [result] = response.json()["results"]
    assert (result["success"], result["garmin_pending"]) == (True, True)
    assert "Garmin da aggiornare" in result["warning"]
    assert cal.sessions() == {}
    cal.down = None
    if restore:
        restore()
    cal.push()
    assert cal.sync.client.schedule == {} and cal.sync.client.workouts == {} and garmin_push._links("u") == {}


def test_deleting_a_copy_of_the_user_keeps_the_session(cal):
    session = cal.session(2)
    cal.push()
    copy = cal.copy(cal.entry(2), 8)
    response = cal.delete(copy)
    assert response.status_code == 200 and response.json()["results"][0]["passo_session_id"] is None, response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.days() == [2]


def test_an_external_workout_still_needs_confirmation_and_leaves_passo_alone(cal):
    session = cal.session(2)
    cal.push()
    outside = cal.external(3)
    response = cal.delete(outside)
    assert response.status_code == 409 and response.json()["category"] == "external_workout"
    assert response.json()["workouts"] == [{"workout_id": outside["workout_id"], "title": outside["title"],
                                            "date": outside["date"]}]
    assert cal.delete(outside, confirm_external_ids=[outside["workout_id"]]).status_code == 200
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.days() == [2]


def test_a_multiple_deletion_writes_nothing_until_every_external_is_confirmed(cal):
    first, second = cal.session(2), cal.session(3, title="Lungo")
    cal.push()
    outside = cal.external(5)
    copy = cal.copy(cal.entry(2), 8)
    selected = [cal.entry(2), cal.entry(3), outside, copy]
    before = dict(cal.sync.client.schedule)
    response = cal.delete(*selected)
    assert response.status_code == 409 and response.json()["category"] == "external_workout", response.text
    assert set(cal.sessions()) == {first["id"], second["id"]} and cal.sync.client.schedule == before
    response = cal.delete(*selected, confirm_external_ids=[outside["workout_id"]])
    assert response.status_code == 200, response.text
    results = response.json()["results"]
    assert [r["success"] for r in results] == [True] * 4
    assert [r["passo_session_id"] for r in results] == [first["id"], second["id"], None, None]
    assert cal.sessions() == {} and cal.sync.client.schedule == {} and cal.sync.client.workouts == {}
    cal.nothing_comes_back()


# ---- a workout Passo matched but did not create ------------------------------------------------------


def _adopted(cal, offset=2):
    session = cal.session(offset)
    payload = cal.sync.build_workout_payload(garmin_push._session_model(session))
    workout_id = cal.sync.client.upload_workout(payload)["workoutId"]
    cal.sync.client.schedule_workout(workout_id, cal.day(offset).isoformat())
    assert cal.push().adopted == 1
    return session, workout_id


def test_an_adopted_workout_moves_the_session_only_after_confirmation(cal):
    session, workout_id = _adopted(cal)
    entry = cal.entry(2)
    before = dict(cal.sync.client.schedule)
    response = cal.move(entry, 4)
    assert response.status_code == 409 and response.json()["category"] == "external_workout", response.text
    assert response.json()["workouts"][0]["passo_session_id"] == session["id"]
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.sync.client.schedule == before
    response = cal.move(entry, 4, confirm_external_ids=[workout_id], confirm_passo_session_ids=[session["id"]])
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.sessions()[session["id"]] == cal.day(4).isoformat() and cal.days() == [4]
    assert cal.sync.client.uploads == 1
    cal.nothing_comes_back()


def test_an_adopted_workout_is_deleted_from_both_after_confirmation(cal):
    session, workout_id = _adopted(cal)
    entry = cal.entry(2)
    assert cal.delete(entry).status_code == 409 and set(cal.sessions()) == {session["id"]}
    response = cal.delete(entry, confirm_external_ids=[workout_id])
    assert response.status_code == 200 and response.json()["results"][0]["success"], response.text
    assert cal.sessions() == {} and cal.sync.client.schedule == {}
    cal.nothing_comes_back()


def test_an_adopted_workout_is_not_touched_with_garmin_unreachable(cal):
    session, _ = _adopted(cal)
    entry = cal.entry(2)
    cal.down = garmin_session.GarminRequestFailed(503, "integration_unavailable", "Garmin non disponibile")
    for response in (cal.move(entry, 4), cal.delete(entry)):
        assert response.status_code == 503, response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat()


# ---- what the screens read ---------------------------------------------------------------------------


def test_the_calendar_says_which_entries_are_a_session_of_passo(cal):
    session = cal.session(2)
    cal.push()
    copy = cal.copy(cal.entry(2), 8)
    outside = cal.external(3)
    response = cal.client.get("/garmin/workouts", params={"start": cal.day(0).isoformat(),
                                                          "end": cal.day(10).isoformat()})
    assert response.status_code == 200, response.text
    marked = {w["scheduled_workout_id"]: w["passo_session_id"] for w in response.json()["workouts"]}
    assert marked == {cal.entry(2)["scheduled_workout_id"]: session["id"],
                      copy["scheduled_workout_id"]: None, outside["scheduled_workout_id"]: None}


def test_a_failed_push_of_the_moved_session_is_reported_by_the_push_status(cal):
    cal.session(2)
    cal.push()
    restore = _fault(cal.sync, "schedule_workout", "net")
    assert cal.move(cal.entry(2), 4).json()["garmin_pending"] is True
    restore()
    assert garmin_push.status("u")["counts"] == {"ok": 0, "pending": 0, "failed": 1}


# ---- what changes between the screen and the request -------------------------------------------------


def test_moving_back_to_the_day_garmin_still_shows_moves_the_session_back(cal):
    session = cal.session(2)
    cal.push()
    entry = cal.entry(2)
    cal.down = garmin_session.GarminRequestFailed(503, "integration_unavailable", "Garmin non disponibile")
    assert cal.move(entry, 4).json()["garmin_pending"] is True
    cal.down = None
    response = cal.move(entry, 2)
    assert response.status_code == 200 and response.json()["garmin_pending"] is False, response.text
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.days() == [2]
    cal.nothing_comes_back()


def test_a_session_deleted_meanwhile_is_not_reported_as_a_garmin_delay(cal, monkeypatch):
    first, second = cal.session(2), cal.session(3, title="Lungo")
    cal.push()
    entries = [cal.entry(2), cal.entry(3)]
    lookup = garmin_push.linked_sessions

    def then_deleted(user_id, workouts):
        linked = lookup(user_id, workouts)
        programs.delete_session("u", first["id"])
        return linked

    monkeypatch.setattr(garmin_push, "linked_sessions", then_deleted)
    response = cal.delete(*entries)
    assert response.status_code == 200, response.text
    assert [r["garmin_pending"] for r in response.json()["results"]] == [False, False]
    assert cal.sessions() == {} and cal.sync.client.schedule == {}


def test_a_database_failure_is_not_reported_as_a_garmin_delay(cal, monkeypatch):
    session = cal.session(2)
    cal.push()

    def broken(*_, **__):
        raise RuntimeError("database non disponibile")

    monkeypatch.setattr(programs, "update_session", broken)
    with pytest.raises(RuntimeError):
        cal.move(cal.entry(2), 4)
    assert cal.sessions()[session["id"]] == cal.day(2).isoformat() and cal.days() == [2]


def test_a_matched_workout_that_garmin_does_not_remove_is_reported_as_such(cal):
    session, workout_id = _adopted(cal)
    restore = _fault(cal.sync, "unschedule_workout", "net")
    response = cal.delete(cal.entry(2), confirm_external_ids=[workout_id])
    restore()
    assert response.status_code == 200, response.text
    [result] = response.json()["results"]
    assert (result["success"], result["garmin_pending"]) == (True, True)
    assert "controlla" in result["warning"] and cal.sessions() == {}
