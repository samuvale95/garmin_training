"""A write that changes nothing the user read (the sync noting a heart-rate sensor) stops
neither a reactivation nor an AI generation; a real change still does."""
from datetime import timedelta

import pytest

from training_plan import db, goal_fit, llm, plan_generator, programs

from .test_plan_renewal import (  # noqa: F401 - fixtures
    RACE, START, TODAY0, history_before, sessions_of, start_program, store,
)
from .test_programs import local_store  # noqa: F401 - fixture


def sync_writes():
    with db.connect() as conn:
        conn.execute("UPDATE activity SET hr_source='wrist' WHERE user_id='u'")


def test_reactivation_ignores_writes_that_change_nothing_shown(store):
    history_before()
    plan_id = start_program()
    programs.toggle_program("u", plan_id, False)
    review = programs.review_activation("u", plan_id)
    sync_writes()
    assert programs.toggle_program("u", plan_id, True, review["token"], True) == {"ok": True}


def test_reactivation_still_stops_when_what_was_shown_changed(store):
    history_before()
    plan_id = start_program()
    programs.toggle_program("u", plan_id, False)
    review = programs.review_activation("u", plan_id)
    first = sessions_of(plan_id)[-1]
    programs.update_session("u", first["id"], {"title": "Un'altra"})
    with pytest.raises(programs.PlanningError) as error:
        programs.toggle_program("u", plan_id, True, review["token"], True)
    assert error.value.status == 409


def generate_with(change):
    draft = programs.create_draft("u", {"name": "Nuovo", "source": "ai", "kind": "program", "mode": "new",
                                        "inputs": {"sports": ["running"], "user_prompt": "vai"}})
    job = programs.begin_generation("u", draft["id"], draft["revision"])
    change()
    programs.generate_draft("u", draft["id"], job["job_token"])
    return programs.get_draft("u", draft["id"])


def test_generation_ignores_writes_that_change_nothing_it_reads(store):
    history_before()
    draft = generate_with(sync_writes)
    assert draft["status"] == "draft", draft["error"]


def test_generation_still_stops_when_the_availability_changed(store):
    history_before()
    draft = generate_with(lambda: programs.save_constraints(
        "u", {"expected_revision": 0, "available_days": [2], "max_daily_minutes": None, "max_sessions_per_day": 1}))
    assert draft["status"] == "failed" and "cambiato" in draft["error"]["message"]


def test_weekly_kilometres_of_the_goal_check_count_running_only():
    goal = plan_generator.goal_from_dict({"race_date": (START + timedelta(days=20)).isoformat(), "distance_km": 10})

    def session(offset, sport, km):
        return plan_generator.session_from_dict({
            "date": (START + timedelta(days=offset)).isoformat(), "sport": sport, "title": sport,
            "steps": [{"type": "interval", "duration_type": "distance", "duration_value": km}]})

    fit = goal_fit.assess_plan_fit([session(1, "running", 8), session(2, "cycling", 60),
                                    session(3, "swimming", 2)], goal, START)
    assert [round(w.km, 1) for w in fit.weekly_volume] == [8.0]
    assert fit.peak_week_km == 8.0 and fit.weekly_volume[0].sessions == 3
