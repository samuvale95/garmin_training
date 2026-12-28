"""A move from the Garmin calendar onto a day that already has the same workout is refused
before anything is written. Only the move in progress may find its own entry there."""

import os
import random
from collections import Counter
from datetime import date

import pytest
import requests
from garminconnect import GarminConnectConnectionError

from .test_garmin_linked import _adopted, cal  # noqa: F401
from .test_garmin_moves import local_links, writable  # noqa: F401
from .test_garmin_push import Crash, _fault

OCCUPIED = "L’allenamento è già in calendario quel giorno. Per lasciarne uno solo, elimina l’altro."
KINDS = ["passo", "adopted", "external", "passo_copy"]


def _moving(cal, kind):
    """The entry on day 2 the user picks up, and what a confirmation of its move names."""
    if kind == "adopted":
        session, workout_id = _adopted(cal)
        return cal.entry(2), {"confirm_external_ids": [workout_id], "confirm_passo_session_ids": [session["id"]]}
    if kind == "external":
        entry = cal.external(2)
        return entry, {"confirm_external_ids": [entry["workout_id"]]}
    session = cal.session(2)
    cal.push()
    if kind == "passo":
        return cal.entry(2), {"confirm_passo_session_ids": [session["id"]]}
    # The user's own second entry of a Passo workout: no session is behind it.
    copy = cal.copy(cal.entry(2), 3)
    del cal.sync.client.schedule[cal.entry(2)["scheduled_workout_id"]]
    cal.sync.client.schedule[copy["scheduled_workout_id"]] = (copy["workout_id"], cal.day(2).isoformat())
    return cal.entry(2), {}


def _refused(response):
    assert response.status_code == 409 and response.json()["category"] == "workout_changed", response.text
    assert response.json()["message"] == OCCUPIED, response.text


def _state(cal):
    with cal.connect() as conn:
        links = conn.execute("SELECT * FROM garmin_link WHERE user_id = 'u' ORDER BY session_id").fetchall()
    return dict(cal.sync.client.schedule), cal.sessions(), links


@pytest.mark.parametrize("confirmed", [False, True], ids=["asked", "confirmed"])
@pytest.mark.parametrize("offset", [6, 35])
@pytest.mark.parametrize("kind", KINDS)
def test_a_move_onto_a_day_that_has_the_workout_writes_nothing(cal, kind, offset, confirmed):
    entry, confirmation = _moving(cal, kind)
    cal.copy(entry, offset)
    before = _state(cal)
    # No point in asking to confirm a move that cannot happen.
    _refused(cal.move(entry, offset, **(confirmation if confirmed else {})))
    assert _state(cal) == before


def test_the_users_copy_is_not_moved_onto_the_entry_of_the_session(cal):
    cal.session(2)
    cal.push()
    copy = cal.copy(cal.entry(2), 4)
    before = _state(cal)
    _refused(cal.move(copy, 2))
    assert _state(cal) == before


@pytest.mark.parametrize("kind", ["passo", "adopted"])
def test_a_session_whose_old_entry_is_gone_does_not_take_the_copy_on_the_new_day(cal, kind):
    entry, confirmation = _moving(cal, kind)
    cal.copy(entry, 4)
    del cal.sync.client.schedule[entry["scheduled_workout_id"]]
    before = _state(cal)
    response = cal.move(entry, 4, **confirmation)
    assert response.status_code == 409 and response.json()["category"] == "workout_changed", response.text
    assert _state(cal) == before


@pytest.mark.parametrize("kind", KINDS)
def test_the_entry_itself_already_moved_on_garmin_is_not_a_second_one(cal, kind):
    """Moved in Garmin Connect, which kept its calendar ID, while the screen still shows the old day."""
    entry, confirmation = _moving(cal, kind)
    cal.sync.client.schedule[entry["scheduled_workout_id"]] = (entry["workout_id"], cal.day(4).isoformat())
    before = dict(cal.sync.client.schedule)
    response = cal.move(entry, 4, **confirmation)
    assert response.status_code == 200 and response.json()["success"], response.text
    assert cal.sync.client.schedule == before

# ---- asking the same move again completes it --------------------------------------------------------


@pytest.mark.parametrize(("method", "failure"), [("unschedule_workout", "net"), ("unschedule_workout", "429"),
                                                 ("schedule_workout", "lost")])
@pytest.mark.parametrize("kind", KINDS)
def test_the_same_move_again_completes_it(cal, kind, method, failure):
    entry, confirmation = _moving(cal, kind)
    restore = _fault(cal.sync, method, failure)
    cal.move(entry, 4, **confirmation)
    restore()
    # The push of the same request may already have recovered the lost answer.
    assert cal.days() in ([2, 4], [4])
    response = cal.move(entry, 4, **confirmation)
    assert response.status_code == 200 and response.json()["success"], response.text
    assert cal.days() == [4]


@pytest.mark.parametrize("kind", ["external", "passo_copy"])
def test_a_copy_added_after_a_refused_move_is_not_the_move(cal, kind):
    entry, confirmation = _moving(cal, kind)
    restore = _fault(cal.sync, "schedule_workout", "429")
    cal.move(entry, 4, **confirmation)
    restore()
    cal.copy(entry, 4)
    before = _state(cal)
    _refused(cal.move(entry, 4, **confirmation))
    assert _state(cal) == before


@pytest.mark.parametrize("kind", ["external", "passo_copy"])
def test_a_copy_that_was_there_before_a_lost_answer_is_not_the_move(cal, kind):
    """The calendar is read again just before writing: what it shows then is the user's."""
    entry, confirmation = _moving(cal, kind)
    listed, schedule, added = cal.sync.list_scheduled_workouts, cal.sync.client.schedule_workout, []

    def read(start, end):
        entries = listed(start, end)
        if not added:  # the user, after the calendar was checked
            added.append(schedule(entry["workout_id"], cal.day(4).isoformat()))
        return entries

    restore = _fault(cal.sync, "schedule_workout", "net")
    cal.sync.list_scheduled_workouts = read
    cal.move(entry, 4, **confirmation)
    cal.sync.list_scheduled_workouts = listed
    restore()
    before = _state(cal)
    _refused(cal.move(entry, 4, **confirmation))
    assert _state(cal) == before


def test_the_record_of_a_half_done_move_goes_once_it_is_completed(cal):
    entry, confirmation = _moving(cal, "external")
    restore = _fault(cal.sync, "unschedule_workout", "net")
    cal.move(entry, 4, **confirmation)
    restore()

    def records():
        with cal.connect() as conn:
            return conn.execute("SELECT scheduled_id, move_date FROM garmin_move WHERE user_id = 'u'").fetchall()

    assert records() == [(entry["scheduled_workout_id"], date.fromisoformat(cal.day(4).isoformat()))]
    assert cal.move(entry, 4, **confirmation).json()["success"]
    assert records() == []


# ---- a half move of an entry no session holds ------------------------------------------------------


def _days_of(cal, entry):
    """The days the moved workout is on (the push also writes the session behind a `passo_copy`)."""
    return sorted((date.fromisoformat(day) - cal.today).days for workout_id, day in
                  cal.sync.client.schedule.values() if workout_id == entry["workout_id"])


def _records(cal):
    with cal.connect() as conn:
        return conn.execute("SELECT scheduled_id, move_date FROM garmin_move WHERE user_id = 'u'").fetchall()


def _half_moved(cal, kind, method="unschedule_workout", failure="net"):
    """The entry of day 2 asked onto day 4, and left on both."""
    entry, confirmation = _moving(cal, kind)
    restore = _fault(cal.sync, method, failure)
    cal.move(entry, 4, **confirmation)
    restore()
    assert cal.days() == [2, 4] and len(_records(cal)) == 1
    return entry, confirmation


HALVES = [("unschedule_workout", "net"), ("unschedule_workout", "429"), ("schedule_workout", "lost")]


@pytest.mark.parametrize(("method", "failure"), HALVES)
@pytest.mark.parametrize("kind", ["external", "passo_copy"])
def test_a_half_moved_workout_goes_to_no_other_day(cal, kind, method, failure):
    entry, confirmation = _half_moved(cal, kind, method, failure)
    arrived = cal.entry(4)
    before = dict(cal.sync.client.schedule)
    for moving in (entry, arrived):
        response = cal.move(moving, 5, **confirmation)
        assert response.status_code == 409 and response.json()["category"] == "workout_changed", response.text
        assert "rimasto a metà" in response.json()["message"], response.text
        assert cal.sync.client.schedule == before and len(_records(cal)) == 1
    assert cal.move(entry, 4, **confirmation).json()["success"]
    assert cal.days() == [4] and _records(cal) == []


@pytest.mark.parametrize("removed", [2, 4], ids=["the old one", "the new one"])
@pytest.mark.parametrize("kind", ["external", "passo_copy"])
def test_deleting_one_of_the_two_ends_the_half_move(cal, kind, removed):
    _, confirmation = _half_moved(cal, kind)
    left = cal.entry(6 - removed)
    response = cal.delete(cal.entry(removed), **confirmation)
    assert response.status_code == 200, response.text
    assert cal.days() == [6 - removed] and _records(cal) == []
    assert cal.move(left, 5, **confirmation).json()["success"]
    assert cal.days() == [5] and _records(cal) == []


@pytest.mark.parametrize("closing", ["move", "push"])
@pytest.mark.parametrize("kind", ["external", "passo_copy"])
def test_an_old_entry_removed_with_a_lost_answer_leaves_no_record(cal, kind, closing):
    entry, confirmation = _moving(cal, kind)
    restore = _fault(cal.sync, "unschedule_workout", "lost")
    cal.move(entry, 4, **confirmation)
    restore()
    assert cal.days() == [4] and len(_records(cal)) == 1
    if closing == "move":
        assert cal.move(entry, 4, **confirmation).json()["success"]
    else:
        cal.push()
    assert _days_of(cal, entry) == [4] and _records(cal) == []


@pytest.mark.parametrize("kind", ["external", "passo_copy"])
def test_a_schedule_that_created_nothing_leaves_no_record_to_claim_a_copy(cal, kind):
    """The user gives up, then schedules the workout on that day themselves."""
    entry, confirmation = _moving(cal, kind)
    restore = _fault(cal.sync, "schedule_workout", "net")
    cal.move(entry, 4, **confirmation)
    restore()
    assert _records(cal) == []
    cal.copy(entry, 4)
    before = dict(cal.sync.client.schedule)
    _refused(cal.move(entry, 4, **confirmation))
    assert cal.sync.client.schedule == before


@pytest.mark.parametrize("kind", ["external", "passo_copy"])
def test_an_outcome_nobody_could_read_is_settled_by_the_push(cal, kind):
    entry, confirmation = _moving(cal, kind)
    restore = _fault(cal.sync, "schedule_workout", "net")
    listed, calls = cal.sync.list_scheduled_workouts, []

    def offline_after_the_write(start, end):
        if calls:
            raise requests.ConnectionError("offline")
        return listed(start, end)

    original = cal.sync.client.schedule_workout

    def writing(*args):
        calls.append(args)
        return original(*args)

    cal.sync.client.schedule_workout = writing
    cal.sync.list_scheduled_workouts = offline_after_the_write
    cal.move(entry, 4, **confirmation)
    cal.sync.list_scheduled_workouts = listed
    restore()
    assert cal.days() == [2] and len(_records(cal)) == 1
    cal.push()
    assert _days_of(cal, entry) == [2] and _records(cal) == []


def test_the_new_entry_of_a_confirmed_move_with_a_lost_answer_goes_nowhere_else(cal):
    """The session's link has not learnt the new ID, so the entry looks like any other."""
    session, workout_id = _adopted(cal)
    entry = cal.entry(2)
    original, listed = cal.sync.client.schedule_workout, cal.sync.list_scheduled_workouts

    def lost(*args):
        original(*args)
        cal.sync.list_scheduled_workouts = _offline  # and nothing else gets through
        raise TimeoutError("lost response")

    cal.sync.client.schedule_workout = lost
    cal.move(entry, 4, confirm_external_ids=[workout_id], confirm_passo_session_ids=[session["id"]])
    cal.sync.client.schedule_workout, cal.sync.list_scheduled_workouts = original, listed
    assert cal.days() == [2, 4]
    before = _state(cal)
    response = cal.move(cal.entry(4), 5, confirm_external_ids=[workout_id])
    assert response.status_code == 409 and "rimasto a metà" in response.json()["message"], response.text
    assert _state(cal) == before
    cal.push()
    assert cal.days() == [4]


def _offline(*_):
    raise requests.ConnectionError("offline")


# ---- entries no session holds, moved at random while Garmin fails ----------------------------------

FAILURES = (Crash, requests.RequestException, GarminConnectConnectionError, TimeoutError)


FIRST_SEED = int(os.getenv("PASSO_FUZZ_START", "0"))


@pytest.mark.parametrize("seed", range(FIRST_SEED, FIRST_SEED + int(os.getenv("PASSO_FUZZ_SEEDS", "10"))))
def test_random_moves_of_the_users_entries_converge_without_doubles(cal, seed):
    rng = random.Random(seed)
    workouts = [cal.external(offset, title=f"Uscita {offset}")["workout_id"] for offset in (2, 3)]
    schedule = cal.sync.client.schedule
    wanted = Counter(workout_id for workout_id, _ in schedule.values())

    def halves():
        """The calendar IDs of the entries of a move still half done: both are there."""
        with cal.connect() as conn:
            rows = conn.execute("SELECT scheduled_id, move_scheduled_id FROM garmin_move "
                                "WHERE user_id = 'u'").fetchall()
        return {key for row in rows if all(key in schedule for key in row) for key in row}

    def attempt(action):
        method = rng.choice(["schedule_workout", "unschedule_workout", None, None, None])
        kind = rng.choice(["429", "net", "lost", "refused"])
        restore = _fault(cal.sync, method, kind) if method else lambda: None
        try:
            return method, kind, action().status_code
        except FAILURES:
            return method, kind, None
        finally:
            restore()

    asked = []
    for step in range(30):
        workout_id = rng.choice(workouts)
        if rng.random() < 0.15:
            day = cal.day(rng.randint(2, 7)).isoformat()
            if (workout_id, day) not in schedule.values():
                cal.sync.client.schedule_workout(workout_id, day)
                wanted[workout_id] += 1
        if rng.random() < 0.1:
            cal.push()
        # The user deletes one of two entries of a workout (the last one would take it from the library).
        twice = sorted(key for key, (w, _) in schedule.items() if Counter(v[0] for v in schedule.values())[w] > 1)
        if twice and rng.random() < 0.12:
            entry = cal.entry(scheduled_id=rng.choice(twice))
            spare = halves()  # one half of a move is not a second workout the user asked for
            attempt(lambda: cal.delete(entry, confirm_external_ids=[entry["workout_id"]]))
            if entry["scheduled_workout_id"] not in schedule and entry["scheduled_workout_id"] not in spare:
                wanted[entry["workout_id"]] -= 1
            continue
        if asked and rng.random() < 0.4:
            entry, offset = asked[-1]  # the same move again, as after an error
        else:
            chosen = rng.choice(sorted(schedule))
            entry, offset = cal.entry(scheduled_id=chosen), rng.randint(2, 7)
        asked.append((entry, offset))
        occupied = [key for key, (w, d) in schedule.items()
                    if w == entry["workout_id"] and d == cal.day(offset).isoformat()
                    and key != entry["scheduled_workout_id"]]
        source = schedule.get(entry["scheduled_workout_id"])
        before, mid_move = dict(schedule), halves()
        method, kind, status = attempt(lambda: cal.move(entry, offset, confirm_external_ids=[entry["workout_id"]]))
        log = (seed, step, method, kind, entry, offset, status, before, dict(schedule))
        if occupied and source and not mid_move:
            assert status == 409 and schedule == before, log
        held = Counter(w for w, _ in schedule.values())
        assert all(held[w] >= wanted[w] for w in workouts), log

    # Garmin answers again: the push settles what it can, and each half move is asked once more.
    cal.push()
    with cal.connect() as conn:
        open_moves = conn.execute("SELECT scheduled_id, move_date FROM garmin_move WHERE user_id = 'u'").fetchall()
    for scheduled_id, move_date in open_moves:
        offset = (move_date - cal.today).days
        entry = cal.entry(scheduled_id=scheduled_id)
        response = cal.move(entry, offset, confirm_external_ids=[entry["workout_id"]])
        if response.status_code != 200:  # a copy of their own is on that day too: they drop the old one
            assert cal.delete(entry, confirm_external_ids=[entry["workout_id"]]).status_code == 200
    held = Counter(w for w, _ in schedule.values())
    assert {w: held[w] for w in workouts} == {w: wanted[w] for w in workouts}, (seed, dict(schedule))
    assert _records(cal) == [], seed
