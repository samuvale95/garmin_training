from contextlib import contextmanager
from datetime import date

import pytest
import requests
from fastapi.testclient import TestClient

from training_plan import garmin_push, garmin_sync
from training_plan.api import app, garmin_session, routes_garmin
from training_plan.garmin_sync import GarminSync

from .test_garmin_push import memory_moves


DAY = date(2026, 8, 1)
DELETE = "/garmin/deletions/apply"
MOVE = "/garmin/workouts/reschedule"
OWNED = {"scheduled_workout_id": 1, "workout_id": 10, "date": str(DAY), "sport": "running", "title": "Passo"}
EXTERNAL = {"scheduled_workout_id": 2, "workout_id": 11, "date": str(DAY), "sport": "running", "title": "Client title"}


class FakeGarmin:
    def __init__(self):
        self.events = []
        self.read_errors = {}
        self.missing = set()
        self.delete_errors = {}
        self.fail_schedule = False
        self.lose_schedule_response = False
        self.fail_unschedule = False
        self.calendar = [
            {"id": 1, "workoutId": 10, "date": str(DAY), "title": "Passo", "sportType": "running"},
            {"id": 2, "workoutId": 11, "date": str(DAY), "title": "Calendar title", "sportType": "running"},
        ]

    def get_workout_by_id(self, workout_id):
        self.events.append(("read", workout_id))
        if workout_id in self.missing:
            response = requests.Response()
            response.status_code = 404
            raise requests.HTTPError(response=response)
        if workout_id in self.read_errors:
            raise self.read_errors[workout_id]
        # A syntactically valid marker copied from another workout grants no rights.
        return {
            "workoutId": workout_id,
            "workoutName": "Passo" if workout_id == 10 else "Remote title",
            "description": "[Passo:token-for-10]\nNotes",
        }

    def get_scheduled_workouts(self, year, month):
        self.events.append(("calendar", year, month))
        return {"calendarItems": self.calendar}

    def unschedule_workout(self, schedule_id):
        self.events.append(("unschedule", schedule_id))
        if self.fail_unschedule:
            raise requests.ConnectionError("hidden provider text")
        self.calendar = [item for item in self.calendar if item["id"] != schedule_id]

    def delete_workout(self, workout_id):
        self.events.append(("delete", workout_id))
        if workout_id in self.delete_errors:
            raise self.delete_errors[workout_id]
        self.missing.add(workout_id)

    def schedule_workout(self, workout_id, new_date):
        self.events.append(("schedule", workout_id, new_date))
        if self.fail_schedule:
            raise requests.ConnectionError("hidden provider text")
        schedule_id = max(item["id"] for item in self.calendar) + 1
        self.calendar.append({"id": schedule_id, "workoutId": workout_id, "date": new_date,
                              "title": "Remote title", "sportType": "running"})
        if self.lose_schedule_response:
            raise requests.Timeout("hidden provider text")
        return {"workoutScheduleId": schedule_id}

    @property
    def writes(self):
        return [event for event in self.events if event[0] in {"unschedule", "delete", "schedule"}]


@pytest.fixture
def api(monkeypatch, tmp_path):
    remote = FakeGarmin()
    sync = GarminSync(tokenstore=str(tmp_path))
    sync._client = remote
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "mutation-test")
    monkeypatch.delenv("PASSO_GARMIN_READONLY", raising=False)
    monkeypatch.setattr(garmin_session, "run", lambda user_id, work: work(sync))
    monkeypatch.setattr(garmin_push, "session_for_workout", lambda *args: None)
    monkeypatch.setattr(garmin_push, "ownership_tokens", lambda user_id, ids: {10: {"token-for-10"}}, raising=False)
    monkeypatch.setattr(garmin_push, "_links", lambda user_id: {})
    memory_moves(monkeypatch)

    @contextmanager
    def lock(user_id):
        assert user_id == "mutation-test"
        yield True

    monkeypatch.setattr(garmin_push, "sync_lock", lock)
    return TestClient(app, raise_server_exceptions=False), remote


@pytest.mark.parametrize("confirmation", [None, [], [2], [10, 11], [11, 11], [11, 999]])
def test_batch_requires_exact_external_workout_ids_and_writes_nothing(api, confirmation):
    client, remote = api
    body = {"workouts": [OWNED, EXTERNAL]}
    if confirmation is not None:
        body["confirm_external_ids"] = confirmation
    response = client.post(DELETE, json=body)
    assert response.status_code == 409
    assert response.json()["category"] == "external_workout"
    assert response.json()["workouts"] == [{"workout_id": 11, "title": "Remote title", "date": str(DAY)}]
    assert remote.writes == []


def test_exact_confirmation_preflights_every_item_then_reports_write_failures(api):
    client, remote = api
    remote.delete_errors[11] = requests.ConnectionError("hidden provider text")
    response = client.post(DELETE, json={"workouts": [OWNED, EXTERNAL], "confirm_external_ids": [11]})
    assert response.status_code == 200
    results = response.json()["results"]
    assert [r["success"] for r in results] == [True, False]
    assert "hidden provider text" not in response.text
    assert remote.events.index(("read", 11)) < remote.events.index(("unschedule", 1))
    assert remote.writes == [("unschedule", 1), ("delete", 10), ("unschedule", 2), ("delete", 11)]


@pytest.mark.parametrize("error", [requests.ConnectionError("offline"), RuntimeError("404 Not Found")])
def test_unverified_read_failure_aborts_the_whole_batch(api, error):
    client, remote = api
    remote.read_errors[11] = error
    response = client.post(DELETE, json={"workouts": [OWNED, EXTERNAL], "confirm_external_ids": [11]})
    assert response.status_code == 503
    assert response.json()["category"] == "integration_unavailable"
    assert remote.writes == []


def test_forged_calendar_id_cannot_be_used_to_unschedule_an_external_workout(api):
    client, remote = api
    response = client.post(DELETE, json={"workouts": [{**OWNED, "scheduled_workout_id": 2}]})
    assert response.status_code == 409
    assert response.json()["category"] == "workout_changed"
    assert remote.writes == []


def test_passo_marker_allows_direct_delete_and_missing_workout_is_idempotent(api):
    client, remote = api
    for _ in range(2):
        response = client.post(DELETE, json={"workouts": [OWNED]})
        assert response.status_code == 200
        assert response.json()["results"][0]["success"]
    assert remote.writes == [("unschedule", 1), ("delete", 10)]


def test_external_move_requires_confirmation_and_a_missing_workout_cannot_be_moved(api):
    client, remote = api
    body = {"workout": EXTERNAL, "new_date": "2026-08-03"}
    response = client.post(MOVE, json=body)
    assert response.status_code == 409
    assert response.json()["category"] == "external_workout"
    assert remote.writes == []
    body["confirm_external_ids"] = [11]
    response = client.post(MOVE, json=body)
    assert response.status_code == 200
    assert response.json()["success"]
    remote.missing.add(11)
    response = client.post(MOVE, json=body)
    assert response.status_code == 409 and response.json()["category"] == "workout_changed"
    assert remote.writes == [("schedule", 11, "2026-08-03"), ("unschedule", 2)]


@pytest.mark.parametrize("failure", ["fail_schedule", "lose_schedule_response", "fail_unschedule"])
def test_move_retry_preserves_source_until_destination_exists(api, monkeypatch, failure):
    client, remote = api
    invalidations = []
    monkeypatch.setattr(routes_garmin, "invalidate_calendar", invalidations.append)
    body = {"workout": EXTERNAL, "new_date": "2026-09-03", "confirm_external_ids": [11]}
    setattr(remote, failure, True)
    response = client.post(MOVE, json=body)
    assert response.status_code == 200 and not response.json()["success"]
    assert "hidden provider text" not in response.text
    if failure == "fail_unschedule":
        assert "vecchia data" in response.json()["error"]
    else:
        assert remote.writes == [("schedule", 11, body["new_date"])]
    assert invalidations == []
    assert str(DAY) in {item["date"] for item in remote.calendar if item["workoutId"] == 11}

    setattr(remote, failure, False)
    for _ in range(2):
        response = client.post(MOVE, json=body)
        assert response.status_code == 200 and response.json()["success"]
    assert [item["date"] for item in remote.calendar if item["workoutId"] == 11] == [body["new_date"]]
    assert remote.writes.count(("schedule", 11, body["new_date"])) == (2 if failure == "fail_schedule" else 1)


@pytest.mark.parametrize(("path", "body"), [(DELETE, {"workouts": [OWNED]}),
                                            (MOVE, {"workout": OWNED, "new_date": "2026-08-03"})])
def test_readonly_rejects_before_opening_garmin(api, monkeypatch, path, body):
    client, remote = api
    monkeypatch.setenv("PASSO_GARMIN_READONLY", "1")
    response = client.post(path, json=body)
    assert response.status_code == 409
    assert response.json()["category"] == "read_only"
    assert remote.events == []


# ---- a direct deletion takes what was asked for, not the user's other days --------------------------


def _entry(entry_id, workout_id, day, title="Passo"):
    return {"id": entry_id, "workoutId": workout_id, "date": day, "title": title, "sportType": "running"}


@pytest.fixture
def scheduled(api, monkeypatch):
    client, remote = api
    monkeypatch.setattr(garmin_sync, "_today", lambda: DAY, raising=False)
    # A real month response only lists its own days.
    monkeypatch.setattr(remote, "get_scheduled_workouts", lambda year, month: {"calendarItems": [
        item for item in remote.calendar if item["date"].startswith(f"{year}-{month:02d}")]})
    return client, remote


def _delete(client, *workouts, **extra):
    response = client.post(DELETE, json={"workouts": list(workouts), **extra})
    assert response.status_code == 200, response.text
    return [result["success"] for result in response.json()["results"]]


def _ids(remote):
    return sorted(item["id"] for item in remote.calendar)


@pytest.mark.parametrize("day", ["2026-08-01", "2026-08-20", "2026-07-20"])
def test_a_copy_the_user_scheduled_keeps_the_library_workout(scheduled, day):
    client, remote = scheduled
    remote.calendar.append(_entry(7, 10, day))
    assert _delete(client, OWNED) == [True]
    assert remote.writes == [("unschedule", 1)] and _ids(remote) == [2, 7]
    # Once the last one goes, so does the definition.
    assert _delete(client, {**OWNED, "scheduled_workout_id": 7, "date": day}) == [True]
    assert remote.writes == [("unschedule", 1), ("unschedule", 7), ("delete", 10)]


def test_a_copy_in_a_later_month_of_the_sync_window_is_seen(scheduled, monkeypatch):
    client, remote = scheduled
    monkeypatch.setattr(garmin_sync, "_today", lambda: date(2026, 7, 31), raising=False)
    remote.calendar.append(_entry(7, 10, "2026-08-20"))
    remote.calendar[0]["date"] = "2026-07-31"
    assert _delete(client, {**OWNED, "date": "2026-07-31"}) == [True]
    assert remote.writes == [("unschedule", 1)]


def test_a_confirmed_external_workout_scheduled_elsewhere_stays_in_the_library(scheduled):
    client, remote = scheduled
    remote.calendar.append(_entry(7, 11, "2026-08-20"))
    assert _delete(client, EXTERNAL, confirm_external_ids=[11]) == [True]
    assert remote.writes == [("unschedule", 2)] and _ids(remote) == [1, 7]


def test_selecting_every_entry_deletes_the_definition_once(scheduled):
    client, remote = scheduled
    remote.calendar.append(_entry(7, 10, "2026-08-20"))
    assert _delete(client, OWNED, {**OWNED, "scheduled_workout_id": 7, "date": "2026-08-20"}) == [True, True]
    assert remote.writes == [("unschedule", 1), ("unschedule", 7), ("delete", 10)]


@pytest.mark.parametrize("error", [requests.ConnectionError("offline"), requests.Timeout("slow"),
                                   RuntimeError("odd answer")])
def test_the_library_is_left_alone_when_the_other_days_cannot_be_read(scheduled, monkeypatch, error):
    client, remote = scheduled
    monkeypatch.setattr(garmin_sync, "_today", lambda: date(2026, 7, 20), raising=False)
    read = remote.get_scheduled_workouts

    def only_the_selected_month(year, month):
        if month != DAY.month:
            raise error
        return read(year, month)

    monkeypatch.setattr(remote, "get_scheduled_workouts", only_the_selected_month)
    assert _delete(client, OWNED) == [True]
    assert remote.writes == [("unschedule", 1)]


def test_an_entry_that_could_not_be_removed_keeps_the_definition(scheduled):
    client, remote = scheduled
    remote.fail_unschedule = True
    assert _delete(client, OWNED) == [False]
    assert remote.writes == [("unschedule", 1)]


def _link(**fields):
    return lambda user_id: {"a": {"workout_id": 10, "managed_token": "token-for-10", **fields}}


@pytest.mark.parametrize("user_copy", [False, True])
def test_both_passo_entries_of_an_unfinished_move_go_together(scheduled, monkeypatch, user_copy):
    client, remote = scheduled
    monkeypatch.setattr(garmin_push, "_links", _link(scheduled_id=1, move_scheduled_id=7))
    remote.calendar.append(_entry(7, 10, "2026-08-05"))
    if user_copy:
        remote.calendar.append(_entry(8, 10, "2026-08-20"))
    assert _delete(client, OWNED) == [True]
    assert remote.writes == [("unschedule", 1), ("unschedule", 7), *([] if user_copy else [("delete", 10)])]
    assert _ids(remote) == ([2, 8] if user_copy else [2])


def test_deleting_the_users_copy_leaves_passos_entry(scheduled, monkeypatch):
    client, remote = scheduled
    monkeypatch.setattr(garmin_push, "_links", _link(scheduled_id=1))
    remote.calendar.append(_entry(8, 10, "2026-08-20"))
    assert _delete(client, {**OWNED, "scheduled_workout_id": 8, "date": "2026-08-20"}) == [True]
    assert remote.writes == [("unschedule", 8)] and _ids(remote) == [1, 2]
