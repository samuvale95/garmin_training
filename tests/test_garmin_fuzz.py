"""Random sequences on PostgreSQL, through the routes and the reconciler, against a failing Garmin.

One session is matched to a workout of the user's, the others are Passo's. The user edits the
plan, moves and deletes from the watch calendar, schedules copies of their own (before, during
and after the writes) and programs go off between and during requests. Writes fail for certain
or with an unknown outcome. `PASSO_FUZZ_SEEDS=600` runs it for longer, from seed `PASSO_FUZZ_START`.

The accepted limit: after a write with an unknown outcome, a copy the user adds on that same day
(once the calendar was last read before the write) cannot be told from Passo's entry. Those
copies, and their workouts, are not asserted on. Nor is a copy added while the calendar is looked at for the last time
(one month at a time) or right after, before the library workout is deleted: Garmin cannot make
that deletion conditional.
"""

import os
import random
from datetime import date

import pytest
import requests
from garminconnect import GarminConnectConnectionError

from training_plan import db, garmin_push, garmin_sync, plan_store, programs

from .test_garmin_linked import MOVE, Calendar, _adopted
from .test_garmin_moves import local_links, writable  # noqa: F401
from .test_garmin_push import Crash, _fault

CERTAIN = ("refused", "400", "401", "429")
UNCERTAIN = ("net", "500", "lost", "crash", "crash_after")
READS = ("get_workout_by_id", "get_workouts")
WRITES = ("upload_workout", "schedule_workout", "unschedule_workout", "delete_workout", "update_workout")
DAYS = range(2, 9)
PROGRAMS = ("running", "bici")
FAILURES = (Crash, requests.RequestException, GarminConnectConnectionError, garmin_sync.GarminSyncError)
# States Passo leaves for the user to sort out, by design.
EXPECTED_ERRORS = (garmin_push.MOVE_NOT_SENT, "C’è un workout Garmin simile")


class World:
    def __init__(self, cal, rng):
        self.cal, self.rng = cal, rng
        self.client = cal.sync.client
        self.rate = 0.0
        self.last = {}  # (workout_id, day) -> how the last scheduling call there ended
        self.arrived = []  # (workout_id, day, scheduled_id) of calls that took effect
        self.copies = {}  # calendar ID -> (workout_id, day): the user's, which must stay
        self.unclear = set()  # workout IDs where a copy cannot be told from our entry
        self.moves = []  # confirmed moves of the user's workout: (old ID, old day, new ID)
        self.unread = set()  # copies added since the last read of the calendar
        self.last_look = False  # the read that precedes a library deletion is running
        self.log = []
        self._break_garmin()

    # ---- a Garmin that fails ------------------------------------------------------------------

    def _break_garmin(self):
        for name in READS + WRITES:
            setattr(self.client, name, self._faulty(name, getattr(self.client, name)))
        listed = self.cal.sync.list_scheduled_workouts

        def read(start, end):
            if not self.last_look:
                self.unread.clear()
            entries = listed(start, end)
            if self.rate and self.rng.random() < 0.06:  # the user, while a request is running
                self.cal.sync.list_scheduled_workouts = listed
                self.add_copy()
                self.cal.sync.list_scheduled_workouts = read
            return entries

        self.cal.sync.list_scheduled_workouts = read
        look = self.cal.sync.scheduled_elsewhere

        def last_look(*args):
            self.unread.clear()
            self.last_look = True
            try:
                return look(*args)
            finally:
                self.last_look = False

        self.cal.sync.scheduled_elsewhere = last_look

    def _faulty(self, name, original):
        def call(*args, **kwargs):
            kind = "ok"
            if self.rng.random() < self.rate:
                kind = self.rng.choice(CERTAIN + UNCERTAIN if name in WRITES else ("429", "net", "crash"))
            before = set(self.client.schedule)
            try:
                if kind == "ok":
                    return original(*args, **kwargs)
                setattr(self.client, name, original)
                restore = _fault(self.cal.sync, name, kind)
                try:
                    return getattr(self.client, name)(*args, **kwargs)
                finally:
                    restore()
                    setattr(self.client, name, call)
            finally:
                if name == "schedule_workout":
                    if kind in UNCERTAIN and any(self.copies.get(new) == (args[0], args[1]) for new in self.unread):
                        self.unclear.add(args[0])
                    self.last[(args[0], args[1])] = kind
                    self.arrived += [(args[0], args[1], new) for new in set(self.client.schedule) - before]
                if name == "delete_workout":
                    # Nothing can protect an entry added while the last look, one month at a
                    # time, was going on or after it.
                    for new in [c for c in self.unread if self.copies.get(c, (None,))[0] == args[0]]:
                        if new not in self.client.schedule:
                            del self.copies[new]
        return call

    # ---- what the user does -------------------------------------------------------------------

    def links(self):
        return garmin_push._links("u")

    def _settled(self, workout_id):
        for link in self.links().values():
            replacement = link.get("replacement") or {}
            if workout_id in (link.get("workout_id"), replacement.get("workout_id")):
                if replacement or link.get("move_date") or link.get("status") not in ("ok", "adopted"):
                    return False
        return True

    def add_copy(self):
        if not self.client.workouts:
            return
        links = self.links()
        workout_id = self.rng.choice(sorted(self.client.workouts))
        days = [day for link in links.values() if link.get("workout_id") == workout_id
                for day in (link.get("move_date"), link.get("garmin_date")) if day]
        days += [date.fromisoformat(s["date"]) for s in plan_store.list_sessions("u")]
        day = (self.rng.choice(days) if days and self.rng.random() < 0.8
               else self.cal.day(self.rng.choice(DAYS))).isoformat()
        unknown = self.last.get((workout_id, day)) in UNCERTAIN and not self._settled(workout_id)
        scheduled_id = self.client.next_id = self.client.next_id + 1
        self.client.schedule[scheduled_id] = (workout_id, day)
        if unknown:
            self.unclear.add(workout_id)
        else:
            self.copies[scheduled_id] = (workout_id, day)
            self.unread.add(scheduled_id)
        self.log.append(("copy", scheduled_id, workout_id, day, unknown))

    def linked_entries(self):
        entries = self.cal.sync.list_scheduled_workouts(self.cal.day(-40), self.cal.day(40))
        found = garmin_push.linked_sessions("u", entries)
        return [(entry, found[entry.scheduled_workout_id]) for entry in entries
                if entry.scheduled_workout_id in found]

    def program_of(self, session_id):
        return next(s["plan_id"] for s in plan_store.list_sessions("u") if s["id"] == session_id)

    def off_during_the_request(self, monkeypatch, program):
        claim = garmin_push.claim_legacy
        hit = []

        def then_off(*args, **kwargs):
            claim(*args, **kwargs)
            hit.append(1)
            db.set_plan_active("u", program, False)

        monkeypatch.setattr(garmin_push, "claim_legacy", then_off)

        def done():
            monkeypatch.setattr(garmin_push, "claim_legacy", claim)
            return bool(hit)
        return done

    def request(self, path, body):
        try:
            return self.cal.client.post(path, json=body)
        except FAILURES:
            return None

    def screen_action(self, monkeypatch, action):
        entries = self.linked_entries()
        if not entries:
            return
        entry, sid = self.rng.choice(entries)
        program = self.program_of(sid)
        before = self.cal.sessions()
        off = self.off_during_the_request(monkeypatch, program) if self.rng.random() < 0.2 else lambda: False
        workout = {"scheduled_workout_id": entry.scheduled_workout_id, "workout_id": entry.workout_id,
                   "date": entry.date.isoformat(), "sport": entry.sport, "title": entry.title}
        link = self.links()[sid]
        users = not link.get("managed_token")
        confirm = {"confirm_passo_session_ids": [sid], "confirm_external_ids": [entry.workout_id] if users else []}
        if action == "move":
            new_day = self.cal.day(self.rng.choice(DAYS))
            seen = len(self.arrived)
            response = self.request(MOVE, {"workout": workout, "new_date": new_day.isoformat(), **confirm})
            if users:
                self.moves += [(entry.scheduled_workout_id, entry.date.isoformat(), new)
                               for workout_id, day, new in self.arrived[seen:]
                               if workout_id == entry.workout_id and day == new_day.isoformat()]
        else:
            response = self.request("/garmin/deletions/apply", {"workouts": [workout], **confirm})
        went_off = off()
        status = None if response is None else response.status_code
        self.log.append((action, entry.scheduled_workout_id, sid[:4], status, went_off))
        if went_off:
            assert self.cal.sessions() == before, ("changed with the program off", self.log)
            assert status != 200, ("success with the program off", self.log)
        if status == 200 or (status is None and self.cal.sessions() != before):
            self.copies.pop(entry.scheduled_workout_id, None)  # the user acted on it


def _setup(cal, rng):
    db.ensure_plan("u", plan_id="bici", name="bici")
    adopted, _ = _adopted(cal, offset=3)
    second = cal.session(4, title="Ripetute")
    third = plan_store.create_session(
        "u", {"date": cal.day(5).isoformat(), "sport": "running", "title": "Lungo", "steps": []},
        origin="import", plan_id="bici")
    cal.push()
    return [adopted, second, third]


def _check(world, expected):
    cal = world.cal
    assert set(cal.sessions()) == expected, ("sessions", world.log)
    for scheduled_id, (workout_id, day) in world.copies.items():
        if workout_id not in world.unclear:
            assert cal.sync.client.schedule.get(scheduled_id) == (workout_id, day), (
                "a copy of the user's is gone", scheduled_id, world.log)


def _check_converged(world):
    cal, schedule = world.cal, world.cal.sync.client.schedule
    links, held = world.links(), {}
    for session in plan_store.list_sessions("u"):
        link = links.get(session["id"])
        if link and link.get("workout_id") in world.unclear:
            continue
        assert link, ("never sent", session["id"][:4], world.log)
        if link["status"] == "failed" and str(link["error"]).startswith(EXPECTED_ERRORS):
            held[link.get("scheduled_id")] = True
            continue
        assert link["status"] in ("ok", "adopted") and not link["move_date"] and not link["replacement"], (
            "not settled", session["id"][:4], link, schedule, world.log)
        assert schedule.get(link["scheduled_id"]) == (link["workout_id"], session["date"]), (
            "wrong entry", session["id"][:4], link, schedule, world.log)
        held[link["scheduled_id"]] = True
    for scheduled_id, (workout_id, day) in schedule.items():
        ours = str(cal.sync.client.workouts[workout_id].get("description") or "").startswith("[Passo:")
        if ours and workout_id not in world.unclear and scheduled_id not in world.copies:
            assert scheduled_id in held, ("an entry of Passo's left behind", scheduled_id, workout_id, day,
                                          links, schedule, world.log)
    # A confirmed move whose new entry is still there has taken the old one off.
    for old_id, old_day, new_id in world.moves:
        if new_id in schedule and old_id != new_id and schedule.get(old_id, (None, None))[0] not in world.unclear:
            assert schedule.get(old_id, (None, None))[1] != old_day or old_id in held, (
                "both days of a move left", old_id, new_id, schedule, world.log)


FIRST_SEED = int(os.getenv("PASSO_FUZZ_START", "0"))


@pytest.mark.parametrize("seed", range(FIRST_SEED, FIRST_SEED + int(os.getenv("PASSO_FUZZ_SEEDS", "10"))))
def test_random_actions_and_failures_never_lose_a_session_or_an_entry_of_the_user(
        local_links, writable, monkeypatch, seed):  # noqa: F811
    rng = random.Random(seed)
    cal = Calendar(monkeypatch, local_links)
    expected = {s["id"] for s in _setup(cal, rng)}
    world = World(cal, rng)

    for _ in range(18):
        action = rng.choice(["move"] * 5 + ["edit"] * 3 + ["delete", "remove", "copy", "copy", "toggle", "push"])
        world.rate = rng.choice([0, 0.15, 0.4])
        sessions = plan_store.list_sessions("u")
        if action in ("move", "remove"):
            world.screen_action(monkeypatch, action)
            if action == "remove":
                expected &= set(cal.sessions())
        elif action in ("edit", "delete") and sessions:
            session = rng.choice(sessions)
            if action == "delete":
                programs.delete_session("u", session["id"])
                expected.discard(session["id"])
                world.log.append(("delete in Passo", session["id"][:4]))
            else:
                changes = {"date": cal.day(rng.choice(DAYS)).isoformat()}
                if rng.random() < 0.3:
                    changes["title"] = f"{session['title'].split(' v')[0]} v{rng.randint(1, 99)}"
                try:
                    programs.update_session("u", session["id"], changes)
                    world.log.append(("edit", session["id"][:4], changes))
                except programs.PlanningError:
                    pass
        elif action == "copy":
            world.add_copy()
        elif action == "toggle":
            program, is_active = rng.choice(PROGRAMS), rng.random() < 0.5
            db.set_plan_active("u", program, is_active)
            world.log.append(("program", program, is_active))
        if action != "copy" and rng.random() < 0.7:
            try:
                cal.push()
                world.log.append(("push",))
            except FAILURES:
                world.log.append(("push interrupted",))
        _check(world, expected)

    world.rate = 0
    for program in PROGRAMS:
        db.set_plan_active("u", program, True)
    for _ in range(4):
        cal.push()
    _check(world, expected)
    _check_converged(world)
    schedule = dict(cal.sync.client.schedule)
    cal.push()
    assert cal.sync.client.schedule == schedule, ("the calendar still changes", world.log)
