"""The week of the race: a few short easy runs, maybe some strides, rest the day before,
for every distance. The race does not eat the training around it."""
from datetime import date, timedelta

import pytest

from training_plan import plan_generator, plan_rules, programs, renewal

from .test_plan_renewal import (  # noqa: F401 - fixtures
    START, TODAY0, history_before, minutes_of, renew, run, sessions_of, start_program, store, synced,
)
from .test_programs import local_store  # noqa: F401 - fixture

DISTANCES = (5.0, 10.0, 21.0975, 42.195)


def race_week(first_week_sessions, race):
    monday = race - timedelta(days=race.weekday())
    return [s for s in first_week_sessions
            if monday <= date.fromisoformat(str(s["date"])) <= race and str(s["date"]) != race.isoformat()]


def check_race_week(sessions, race, *, days=range(7), most=35):
    runs = race_week(sessions, race)
    race_eve = race - timedelta(days=1)
    for item in sessions:
        assert str(item["date"]) != race_eve.isoformat(), "il giorno prima si riposa"
    for item in runs:
        day = date.fromisoformat(str(item["date"]))
        assert day.weekday() in days
        assert plan_rules.session_kind(plan_generator.session_from_dict({**item, "date": day.isoformat()})) \
            == plan_rules.KIND_EASY, item["title"]
        assert 15 <= minutes_of({**item, "date": day.isoformat()}) <= most, item["title"]
    return runs


@pytest.mark.parametrize("distance", DISTANCES)
@pytest.mark.parametrize("weekday", [6, 5, 3])
def test_the_race_week_has_a_few_short_easy_runs(store, distance, weekday):
    history_before()
    race = START + timedelta(days=7 + weekday)
    preview = renewal.preview("u", {"distance_km": distance, "race_date": race}, today=START + timedelta(days=6))
    runs = race_week(preview["first_week"], race)
    check_race_week(preview["first_week"], race)
    assert 1 <= len(runs) <= 3, runs
    if weekday >= 5:
        assert len(runs) >= 2, runs
    assert preview["weeks"][-1]["phase"] == "gara"


@pytest.mark.parametrize("distance", DISTANCES)
def test_the_race_week_is_written_by_the_renewal_too(store, distance):
    history_before()
    race = START + timedelta(weeks=8, days=6)
    plan_id = start_program(race=race) if distance == 21.0975 else start_program_for(distance, race)
    for offset in range(1, (race - TODAY0).days):
        day = TODAY0 + timedelta(days=offset)
        synced(day)
        assert "failed" not in [o.kind for o in renew(store, day, compose=lambda messages: None)]
        for session in sessions_of(plan_id):
            if session["date"] == day.isoformat():
                run(day, minutes_of(session) or 1)
    sessions = sessions_of(plan_id)
    assert sum(s["date"] == race.isoformat() for s in sessions) == 1
    runs = check_race_week(sessions, race, days=(0, 2, 4, 6))
    assert len(runs) >= 2, runs
    # No more than about five days without running, race included.
    days = sorted(date.fromisoformat(s["date"]) for s in sessions)
    assert max((b - a).days for a, b in zip(days, days[1:])) <= 5


def start_program_for(distance, race):
    from .test_plan_renewal import set_mode

    set_mode("automatico")
    goal = programs.create_goal("u", {"type": "race", "name": "Gara", "race_date": race.isoformat(),
                                      "distance_km": distance, "sports": ["running"]})
    programs.save_constraints("u", {"expected_revision": 0, "available_days": [0, 2, 4, 6],
                                    "max_daily_minutes": None, "max_sessions_per_day": 1})
    draft = programs.create_draft("u", {
        "name": "Programma", "source": "ai", "kind": "program", "mode": "new", "goal_id": goal["id"],
        "inputs": {"sports": ["running"], "user_prompt": "vai"}})
    job = programs.begin_generation("u", draft["id"], draft["revision"])
    programs.generate_draft("u", draft["id"], job["job_token"])
    draft = programs.get_draft("u", draft["id"])
    checked = programs.validate_draft("u", draft["id"], draft["revision"])
    assert not [c for c in checked["validation"]["confirmations"]], checked["validation"]["confirmations"]
    return programs.activate_draft("u", draft["id"], checked["revision"], checked["validation"]["token"])["plan_id"]


def test_one_available_day_and_little_time_still_give_one_short_run(store):
    history_before()
    race = START + timedelta(days=13)
    preview = renewal.preview("u", {"distance_km": 10.0, "race_date": race, "available_days": [2],
                                    "weekday_minutes": 25}, today=START + timedelta(days=6))
    runs = check_race_week(preview["first_week"], race, days=(2,), most=25)
    assert len(runs) == 1


def test_the_model_may_not_run_the_day_before_the_race(store):
    race = date(2027, 1, 17)
    goal = plan_generator.goal_from_dict({"race_date": race.isoformat(), "distance_km": 10})
    from training_plan.plan_skeleton import SkeletonInputs, build_skeleton

    weeks = build_skeleton(SkeletonInputs(start=START, effective_level=2, recent_weekly_minutes=140,
                                          recent_running_days=3, goal=goal))
    context = plan_rules.RuleContext(2, 140.0, 60.0, START + timedelta(days=6))
    window = plan_generator.build_window(today=START + timedelta(days=6), skeleton=weeks, context=context,
                                         stored=[], days=[], bands=None, goal=goal)
    eve = plan_generator.session_from_dict({"date": (race - timedelta(days=1)).isoformat(), "sport": "running",
                                            "title": "Corsa", "steps": [
                                                {"type": "interval", "duration_type": "time", "duration_value": 30}]})
    assert any("gara" in error for error in plan_generator.check([eve], window))
    fine = plan_generator.compose_fallback(window)
    assert not plan_generator.check(fine, window)
