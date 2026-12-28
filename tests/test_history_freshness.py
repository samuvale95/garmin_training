"""A sync that stopped, or never happened, is not training skipped: the volume neither goes
down nor up for it, and the app says so. Missed training with an up to date sync still counts."""
from datetime import date, timedelta

import pytest

from training_plan import backfill, db, history, plan_adaptation, programs, renewal

from .test_plan_renewal import (  # noqa: F401 - fixtures
    RACE, START, TODAY0, covered, history_before, minutes_of, noon, renew, run, sessions_of, start_program, store,
    synced,
)
from .test_programs import local_store  # noqa: F401 - fixture


def planned_week(plan_id, monday):
    return sum(minutes_of(s) for s in sessions_of(plan_id)
               if 0 <= (date.fromisoformat(s["date"]) - monday).days < 7 and s["date"] != RACE.isoformat())


def lighter_or_end(plan_id, monday):
    week = next(w for w in db.get_skeleton("u", plan_id=plan_id)["weeks"] if w["monday"] == monday.isoformat())
    return week["lighter"] or week["phase"] in ("scarico", "gara")


def walk(store, plan_id, *, weeks, does, syncs):
    """Days go by; `does(day)` says if the planned run is done, `syncs(day)` if it arrives."""
    pending = []
    for offset in range(1, 7 * weeks + 1):
        day = store.day = TODAY0 + timedelta(days=offset)
        if syncs(day):
            for done_day, minutes in pending:
                run(done_day, minutes)
            pending = []
            synced(day)
        renew(store, day)
        for session in sessions_of(plan_id):
            if session["date"] == day.isoformat() and does(day):
                pending.append((day, minutes_of(session) or 1))


STOP = TODAY0 + timedelta(weeks=3)


def test_a_stopped_sync_neither_lowers_nor_raises_the_volume_and_says_so(store):
    history_before()
    plan_id = start_program()
    walk(store, plan_id, weeks=9, does=lambda day: True, syncs=lambda day: day <= STOP)
    held = renewal.get("u", plan_id)["config"]["hold"]
    mondays = [START + timedelta(weeks=k) for k in range(5, 9)]
    for monday in mondays:
        if not lighter_or_end(plan_id, monday):
            assert 0.85 * held <= planned_week(plan_id, monday) <= 1.05 * held + 1, (monday, held)
    before = max(planned_week(plan_id, START + timedelta(weeks=k)) for k in range(3))
    assert held >= before * 0.95, (held, before)
    message = renewal.status("u", store.day)[plan_id]["message"]
    assert message and "Non ricevo le tue corse" in message and "né" in message


def test_missed_training_with_an_up_to_date_sync_still_lowers_the_volume(store):
    history_before()
    plan_id = start_program()
    walk(store, plan_id, weeks=9, does=lambda day: False, syncs=lambda day: True)
    assert max(planned_week(plan_id, START + timedelta(weeks=k)) for k in range(6, 9)) <= 110
    assert "hold" not in renewal.get("u", plan_id)["config"]
    assert renewal.status("u", store.day)[plan_id]["message"] is None


def test_the_volume_moves_again_when_the_sync_comes_back(store):
    history_before()
    plan_id = start_program()
    back = TODAY0 + timedelta(weeks=8)
    walk(store, plan_id, weeks=13, does=lambda day: True, syncs=lambda day: day <= STOP or day >= back)
    assert "hold" not in renewal.get("u", plan_id)["config"]
    assert renewal.status("u", store.day)[plan_id]["message"] is None


def test_the_path_of_a_new_program_is_not_lowered_by_a_stopped_sync(store):
    history_before()
    synced(TODAY0)
    fresh = renewal.preview("u", {}, today=TODAY0 + timedelta(days=1))
    late = renewal.preview("u", {}, today=TODAY0 + timedelta(weeks=3, days=1))
    assert late["weeks"][0]["target_minutes"] == fresh["weeks"][0]["target_minutes"]
    assert late["level"] == fresh["level"]
    assert any("Non ricevo le tue corse" in note for note in late["notes"])


def test_no_missed_session_is_read_in_days_the_app_knows_nothing_about(store):
    history_before()
    synced(TODAY0)
    plan_id = start_program()
    days = sorted(date.fromisoformat(s["date"]) for s in sessions_of(plan_id))
    today = store.day = days[3] + timedelta(days=1)  # the day after the long run

    def check():
        return plan_adaptation.run_check(
            "u", today, days=[], checkins=[], readiness_state=None, threshold_now=None, mode="proposta",
            replan=lambda plan: pytest.fail("niente da riscrivere"))

    assert check() is None
    synced(today)
    with pytest.raises(pytest.fail.Exception):
        check()


def test_an_imported_program_is_adapted_as_before(store):
    from training_plan import plan_store

    history_before()
    db.ensure_plan("u", plan_id="yaml", name="Importato")
    for offset in (8, 20):
        plan_store.create_session("u", {
            "date": (TODAY0 + timedelta(days=offset)).isoformat(), "sport": "running", "title": "Da file",
            "steps": [{"type": "interval", "duration_type": "time", "duration_value": 45}]},
            origin="import", plan_id="yaml")
    called = []

    def replan(plan_id):
        called.append(plan_id)
        raise RuntimeError("basta sapere che è stato chiesto")

    with pytest.raises(RuntimeError):
        plan_adaptation.run_check("u", TODAY0 + timedelta(days=9), days=[], checkins=[], readiness_state=None,
                                  threshold_now=None, mode="proposta", replan=replan)
    assert called == ["yaml"]


def test_the_first_sync_after_a_stop_reads_the_whole_gap(store, monkeypatch):
    asked = []
    monkeypatch.setattr(backfill, "run", lambda user_id, **kw: asked.append(kw["days"]) or backfill.BackfillReport())
    history.set_progress("u", backfill.FULL_SYNC_TASK, done=True)
    backfill.sync_user("u", "incremental")
    synced(date.today() - timedelta(days=30))
    backfill.sync_user("u", "incremental")
    assert asked == [backfill.INCREMENTAL_DAYS, 31]


def test_the_load_check_leaves_the_adaptation_of_other_programs_alone(store):
    """A week far above the ones before: refused where a program is written from the shared
    data, not where an imported one is adapted, and never for the user's own sessions."""
    from training_plan import plan_generator, plan_rules
    from training_plan.plan_skeleton import SkeletonInputs, build_skeleton

    weeks = build_skeleton(SkeletonInputs(start=START, effective_level=2, recent_weekly_minutes=200,
                                          recent_running_days=3, horizon_weeks=3))
    context = plan_rules.RuleContext(2, 200.0, 90.0, TODAY0)
    light = {TODAY0 - timedelta(days=offset): 20.0 for offset in (2, 9, 16)}

    def window(**extra):
        return plan_generator.build_window(today=TODAY0, skeleton=weeks, context=context, stored=[], days=[],
                                           bands=None, goal=None, prior=light, **extra)

    heavy = [plan_generator.session_from_dict({
        "date": (START + timedelta(days=offset)).isoformat(), "sport": "running", "title": "Corsa",
        "steps": [{"type": "interval", "duration_type": "time", "duration_value": 40}]}) for offset in (0, 2, 4)]
    assert plan_generator.load_peaks(heavy, window())
    adapted = window()
    adapted.guard_load = False
    assert not plan_generator.load_peaks(heavy, adapted)
    mine = window()
    mine.locked = heavy
    assert not plan_generator.load_peaks([], mine)
