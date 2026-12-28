"""Domain problems found by the database-first review (points 3, 4, 5, 6, 8 and the deadlock).

Integration tests need PASSO_TEST_DATABASE_URL on a local PostgreSQL (see `local_store`).
"""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from training_plan import checkin, credits, db, history, move_check, plan_adaptation, plan_generator, plan_rules, plan_store, programs, session_variant
from training_plan.api import routes_plan, schemas
from training_plan.api.app import app
from training_plan.checkin import CheckIn
from training_plan.levels import DayTraining
from training_plan.parser import TrainingPlanValidationError, parse_plan_text

from tests.test_programs import activate, draft, local_store, reviewed, seed, session  # noqa: F401

TODAY = programs._today()
SHORT = {"title": "Breve", "steps": [{"type": "interval", "duration_type": "time", "duration_value": 20}]}
HARD_STEPS = [{"reps": 6, "steps": [
    {"type": "interval", "duration_type": "time", "duration_value": 3,
     "target_pace": {"faster_sec_per_km": 240, "slower_sec_per_km": 250}},
    {"type": "recovery", "duration_type": "time", "duration_value": 2},
]}]


def day(offset):
    return (TODAY + timedelta(days=offset)).isoformat()


def hard(offset, title="Ripetute", **extra):
    return {"date": day(offset), "sport": "running", "title": title, "steps": HARD_STEPS, **extra}


def from_draft(user="u", sessions=None):
    """A program the way the app creates it today: its id is `programma-<uuid>`."""
    proposal = reviewed(user, sessions=sessions)
    return activate(proposal, user)["plan_id"]


def rows(user="u"):
    return {s["id"]: s for s in plan_store.list_sessions(user)}


def program_ids(user="u"):
    return {p.id for p in db.list_plans(user)}


@pytest.fixture
def mixed_programs(local_store, monkeypatch):
    checkin.ensure_schema()
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    from training_plan.api import routes_body

    monkeypatch.setattr(routes_body, "body_metrics_or_empty", lambda _: {})
    monday = TODAY - timedelta(days=TODAY.weekday() + 7)
    past_offset = (monday - TODAY).days
    seed(plan_id="active", sessions=[session(day=past_offset + 1), session(day=2)])
    past, future = seed(plan_id="paused", sessions=[
        session(day=past_offset, title="Corsa registrata"),
        session(day=1, title="Lungo sospeso", minutes=180),
    ])
    history.save_activity("u", "strava", 123, monday, {
        "sport": "running", "title": past["title"], "duration_min": 40, "distance_km": 7,
        "summary": {"plan_session_id": past["id"]},
    })
    db.set_plan_active("u", "paused", False)
    return TestClient(app), monday, future


def test_summary_of_a_closed_week_counts_active_plan_and_all_recorded_activity(mixed_programs):
    client, monday, _ = mixed_programs
    response = client.get("/summary/week", params={"monday": monday.isoformat()})
    assert response.status_code == 200
    summary = response.json()
    assert (summary["planned_sessions"], summary["planned_sessions_done"]) == (1, 0)
    assert summary["planned_days_trained"] == 0
    assert (summary["done_sessions"], summary["done_minutes"]) == (1, 40)


def test_progress_credits_activity_without_active_plan_alignment(mixed_programs, monkeypatch):
    from training_plan.api import routes_progress

    client, monday, _ = mixed_programs

    class Sunday(date):
        @classmethod
        def today(cls):
            return monday + timedelta(days=6)

    monkeypatch.setattr(routes_progress, "date", Sunday)
    response = client.get("/progress")
    assert response.status_code == 200
    progress = response.json()
    badges = {badge["key"]: badge["earned"] for badge in progress["badges"]}
    assert badges["primo_passo"] is True
    assert all("Corsa registrata" not in line["reason"] for line in progress["week_lines"])


def test_goal_evaluation_excludes_paused_plan_but_keeps_saved_observations(mixed_programs):
    goal = programs.create_goal("u", {"type": "maintenance", "name": "Continuità"})
    link = programs.program_goals("u", "paused")
    programs.link_program_goals("u", "paused", {
        "expected_context_revision": link["context_revision"], "primary_goal_id": goal["id"],
    })
    db.set_plan_active("u", "paused", True)
    before = programs.evaluate_goal("u", goal["id"])
    db.set_plan_active("u", "paused", False)
    after = programs.evaluate_goal("u", goal["id"])
    assert before["execution"]["planned_sessions"] == 1
    assert after["execution"]["planned_sessions"] == 0
    assert before["execution"]["recorded_activities"] == after["execution"]["recorded_activities"] == 1
    saved = {item["id"]: item for item in programs.list_evaluations("u", goal["id"])}
    assert saved[before["id"]]["execution"] == before["execution"]


@pytest.mark.parametrize("send_stale_calendar", [False, True])
def test_nutrition_uses_active_plan_and_recorded_load(mixed_programs, send_stale_calendar):
    client, monday, future = mixed_programs
    response = client.post("/nutrition/targets", json={
        "date": day(0), "sessions": [future] if send_stale_calendar else [],
    })
    assert response.status_code == 200
    assert response.json()["tomorrow"]["load"] == "riposo"
    response = client.post("/nutrition/targets", json={"date": monday.isoformat()})
    assert response.status_code == 200
    assert response.json()["today"]["session_title"] == "Corsa di 40 minuti"


def test_fitness_fatigue_excludes_paused_future_load(mixed_programs):
    client, monday, _ = mixed_programs
    response = client.get("/body/fitness-fatigue")
    assert response.status_code == 200
    result = response.json()
    forecast = {point["date"]: point["load"] for point in result["projection"]}
    actual = {point["date"]: point["load"] for point in result["history"]}
    assert forecast[day(1)] == 0
    assert forecast[day(2)] > 0
    assert actual[monday.isoformat()] > 0


def fake_replan(calls, proposed, expected_from=None):
    """What the route's `replan(plan_id)` returns: a dry run of the generator."""
    def replan(plan_id="default"):
        calls.append(plan_id)
        start, end = TODAY + timedelta(days=1), TODAY + timedelta(days=14)
        span = (TODAY - timedelta(days=TODAY.weekday()), end)
        return SimpleNamespace(
            window=SimpleNamespace(start=start, end=end),
            proposed=[plan_generator.session_from_dict(s) for s in proposed],
            expected=(*span, plan_store.snapshot("u", *span)), source="ai",
        )
    return replan


def check(replan=lambda plan_id="default": None, mode="automatico", checkins=(), days=()):
    return plan_adaptation.run_check(
        "u", TODAY, days=list(days), checkins=list(checkins), readiness_state=None,
        threshold_now=None, mode=mode, replan=replan,
    )


@pytest.fixture
def adaptation_store(local_store):
    from training_plan import checkin

    checkin.ensure_schema()
    move_check.ensure_schema()
    plan_adaptation.ensure_schema()
    return local_store


# ---- 3. adaptation -------------------------------------------------------------------------


def test_replan_writes_the_active_program_and_leaves_inactive_ones_alone(adaptation_store):
    active = from_draft(sessions=[session(day=2, title="Fondo")])
    plan_store.create_session("u", session(day=-1, title="Saltata", minutes=50), origin="import", plan_id=active)
    seed(plan_id="old", sessions=[session(day=3, title="Spento"), session(day=-2, title="Vecchia saltata", minutes=60)])
    db.set_plan_active("u", "old", False)
    before_old = plan_store.list_sessions("u", plan_id="old")

    calls = []
    result = check(fake_replan(calls, [session(day=4, title="Nuova")]))

    assert result["status"] == "applied"
    assert calls == [active]
    assert [e["message"] for e in result["events"] if "Vecchia saltata" in e["message"]] == []
    assert {s["plan_id"] for s in plan_store.list_sessions("u")} <= program_ids()
    assert plan_store.list_sessions("u", plan_id="default") == []
    assert plan_store.list_sessions("u", plan_id="old") == before_old
    assert [s["title"] for s in plan_store.list_sessions("u", plan_id=active) if s["date"] > day(0)] == ["Nuova"]


def test_replan_does_not_duplicate_another_active_program(adaptation_store):
    seed(plan_id="default", sessions=[session(day=-1, title="Saltata", minutes=50), session(day=2, title="Corsa")])
    seed(plan_id="strength", sessions=[session(day=3, title="Forza", sport="strength_training")])
    before = plan_store.list_sessions("u", plan_id="strength")

    check(fake_replan([], [session(day=4, title="Nuova")]))

    assert plan_store.list_sessions("u", plan_id="strength") == before
    assert [s["title"] for s in plan_store.list_sessions("u") if s["title"] == "Forza"] == ["Forza"]


def test_undo_restores_every_field_of_a_replanned_session(adaptation_store):
    full = {**session(day=2, title="Con tutto"), "priority": "key", "min_duration_minutes": 15.0,
            "short_variant": SHORT, "is_short_active": True}
    swim = {"date": day(3), "sport": "swimming", "title": "Vasche", "pool_length_m": 50.0,
            "steps": [{"type": "interval", "duration_type": "time", "duration_value": 20}]}
    seed(plan_id="default", sessions=[session(day=-1, title="Saltata", minutes=50), full, swim])
    fields = ("date", "sport", "title", "steps", "priority", "min_duration_minutes", "short_variant",
              "is_short_active", "pool_length_m", "origin", "plan_id", "locked")
    future = lambda: sorted(  # noqa: E731
        (json.dumps({k: s[k] for k in fields}, sort_keys=True) for s in rows().values() if s["date"] > day(0))
    )
    before = future()

    result = check(fake_replan([], [session(day=4, title="Nuova")]))
    assert future() != before
    plan_adaptation.undo("u", str(result["id"]), TODAY)

    assert future() == before


def test_softening_drops_the_hard_short_variant_and_undo_brings_it_back(adaptation_store):
    seed(plan_id="default", sessions=[hard(1, priority="key", short_variant={"title": "Ripetute brevi",
         "steps": HARD_STEPS}, is_short_active=True)])
    [before] = rows().values()

    result = check(checkins=[CheckIn(TODAY, "dolore", None, "ginocchio")])

    [softened] = rows().values()
    assert result["status"] == "applied"
    assert plan_rules.session_kind(plan_generator.session_from_dict(softened)) == plan_rules.KIND_EASY
    assert softened["priority"] == "key"
    plan_adaptation.undo("u", str(result["id"]), TODAY)
    [restored] = rows().values()
    assert {k: restored[k] for k in ("title", "steps", "short_variant", "is_short_active")} == {
        k: before[k] for k in ("title", "steps", "short_variant", "is_short_active")}


def test_a_proposal_stored_before_this_change_is_never_written_to_a_guessed_program(adaptation_store):
    plan_id = from_draft(sessions=[session(day=2, title="Fondo")])
    row_id = str(uuid4())
    ops = {"updates": [], "replace": {"start": day(1), "end": day(14), "sessions": [session(day=4, title="Orfana")]}}
    from psycopg.types.json import Jsonb

    with adaptation_store() as conn:
        conn.execute(
            """INSERT INTO plan_adaptation(id,user_id,day,status,events,changes,conflicts,ops,undo)
               VALUES(%s,'u',%s,'pending','[]','[]','[]',%s,'{}')""", [row_id, TODAY, Jsonb(ops)])

    assert plan_adaptation.accept("u", row_id)["status"] == "stale"
    assert [s["plan_id"] for s in plan_store.list_sessions("u")] == [plan_id]


# ---- 4. patching a session ------------------------------------------------------------------


def patch(session_id, user="u", **body):
    return programs.update_session(user, session_id, schemas.SessionPatch.model_validate(body).changes())


def test_patch_saves_every_editable_field(local_store):
    [stored] = seed(sessions=[session()])
    saved = patch(stored["id"], priority="key", min_duration_minutes=15, short_variant=SHORT, is_short_active=True)
    assert (saved["priority"], saved["min_duration_minutes"], saved["is_short_active"]) == ("key", 15.0, True)
    assert saved["short_variant"]["title"] == "Breve"
    cleared = patch(stored["id"], short_variant=None, min_duration_minutes=None)
    assert cleared["short_variant"] is None and cleared["is_short_active"] is False
    assert cleared["min_duration_minutes"] is None


def test_patch_saves_the_pool_and_a_swim_can_change_sport(local_store):
    swim = {"date": day(2), "sport": "swimming", "title": "Vasche", "pool_length_m": 25.0,
            "steps": [{"type": "interval", "duration_type": "time", "duration_value": 20, "stroke": "free"}],
            "short_variant": {"title": "Vasche brevi", "steps": [
                {"type": "interval", "duration_type": "time", "duration_value": 10, "stroke": "free"}]},
            "is_short_active": True}
    [stored] = seed(sessions=[swim])
    assert patch(stored["id"], pool_length_m=50)["pool_length_m"] == 50.0
    # What the web editor sends: date, sport, title, description, steps.
    changed = patch(stored["id"], sport="running", title="Corsa",
                    steps=[{"type": "interval", "duration_type": "time", "duration_value": 30}])
    assert (changed["sport"], changed["pool_length_m"]) == ("running", None)
    assert (changed["short_variant"], changed["is_short_active"]) == (None, False)


def test_an_active_short_variant_survives_the_trip_through_the_model():
    raw = {**session(), "priority": "key", "min_duration_minutes": 15.0, "short_variant": SHORT,
           "is_short_active": True}
    model = plan_generator.session_from_dict(raw)
    assert (model.priority, model.min_duration_minutes, model.is_short_active) == ("key", 15.0, True)
    assert plan_generator.session_duration_minutes(model) == 20
    back = plan_generator.session_to_dict(model)
    assert back["short_variant"]["title"] == "Breve" and back["is_short_active"]


# ---- 5. the goal of an imported file --------------------------------------------------------


def goal_yaml(extra=""):
    return f"""goal:
  race_date: {day(90)}
  distance_km: 21.1
  name: Mezza
  target_time: "1:45:00"
{extra}sessions:
  - date: {day(2)}
    sport: running
    title: Fondo
    steps:
      - type: interval
        duration_type: time
        duration_value: 30
"""


def import_yaml(user="u", text=None, **extra):
    proposal = programs.create_draft(user, {"name": "Gara", "source": "import",
                                            "original_yaml": text or goal_yaml(), **extra})
    proposal = programs.validate_draft(user, proposal["id"], proposal["revision"])
    return programs.activate_draft(user, proposal["id"], proposal["revision"], proposal["validation"]["token"], True)


def test_activating_an_imported_file_keeps_its_race(local_store):
    plan_id = import_yaml()["plan_id"]
    goal = db.get_plan("u", plan_id=plan_id).goal
    assert (goal["race_date"], goal["distance_km"], goal["name"], goal["target_time_seconds"]) == (
        day(90), 21.1, "Mezza", 6300)
    [saved] = programs.list_goals("u")
    assert saved["type"] == "race" and saved["linked_program_ids"] == [plan_id]
    assert programs.program_goals("u", plan_id)["primary_goal_id"] == saved["id"]


def test_importing_the_same_race_twice_links_one_goal(local_store):
    import_yaml()
    import_yaml(text=goal_yaml().replace(day(2), day(3)))
    [saved] = programs.list_goals("u")
    assert len(saved["linked_program_ids"]) == 2


def test_merge_keeps_an_existing_goal_and_adds_one_where_there_is_none(local_store):
    seed(sessions=[session(day=5)])
    import_yaml(mode="merge", target_plan_id="running")
    assert db.get_plan("u", plan_id="running").goal["distance_km"] == 21.1
    other = goal_yaml().replace("21.1", "10").replace(day(2), day(4))
    import_yaml(text=other, mode="merge", target_plan_id="running")
    assert db.get_plan("u", plan_id="running").goal["distance_km"] == 21.1
    assert len(programs.list_goals("u")) == 1


def test_export_import_activate_round_trip_keeps_the_race(local_store):
    from training_plan.parser import serialize_plan

    plan_id = import_yaml()["plan_id"]
    exported = serialize_plan(
        [plan_generator.session_from_dict(s) for s in plan_store.list_sessions("u", plan_id=plan_id)],
        schemas.RaceGoalIn.model_validate(db.get_plan("u", plan_id=plan_id).goal).to_model(),
    )
    other = import_yaml("v", text=exported)["plan_id"]
    assert db.get_plan("v", plan_id=other).goal == db.get_plan("u", plan_id=plan_id).goal


def test_the_chosen_goal_keeps_its_elevation_on_activation_and_linking(local_store):
    goal = programs.create_goal("u", {"type": "race", "name": "Trail", "race_date": day(60), "distance_km": 30,
                                      "elevation_gain_m": 1200})
    proposal = reviewed(sessions=[session()], goal_id=goal["id"])
    plan_id = activate(proposal)["plan_id"]
    assert db.get_plan("u", plan_id=plan_id).goal["elevation_gain_m"] == 1200
    revision = programs.program_goals("u", plan_id)["context_revision"]
    programs.link_program_goals("u", plan_id, {"expected_context_revision": revision, "primary_goal_id": goal["id"]})
    assert db.get_plan("u", plan_id=plan_id).goal["elevation_gain_m"] == 1200
    assert plan_generator.goal_from_dict(db.get_plan("u", plan_id=plan_id).goal).elevation_gain_m == 1200


def test_a_program_with_only_past_sessions_can_be_switched_back_on(local_store):
    seed(plan_id="history", sessions=[session(day=-10)])
    db.set_plan_active("u", "history", False)
    checked = programs.review_activation("u", "history")
    assert checked["conflicts"] == []
    programs.toggle_program("u", "history", True, checked["token"], True)
    assert db.get_plan("u", plan_id="history").is_active


def test_a_program_with_no_sessions_at_all_stays_off(local_store):
    seed(plan_id="empty")
    db.set_plan_active("u", "empty", False)
    checked = programs.review_activation("u", "empty")
    assert [c["code"] for c in checked["conflicts"]] == ["empty_program"]


# ---- manual sessions without a program ------------------------------------------------------


def manual(**extra):
    return {**session(), "acknowledge_insufficient_data": True, **extra}


def visible(user="u"):
    return [s["id"] for s in plan_store.list_sessions(user, only_active=True)]


def test_a_manual_session_never_lands_in_a_switched_off_program(local_store):
    seed(plan_id="default", sessions=[session(day=5)])
    db.set_plan_active("u", "default", False)

    created = programs.create_session("u", manual(id=str(uuid4())))

    assert created["id"] in visible()
    assert created["plan_id"] != "default"
    assert db.get_plan("u", plan_id="default").is_active is False
    assert db.get_plan("u", plan_id=created["plan_id"]).is_active is True
    assert db.get_plan("u").id == created["plan_id"]
    retry = programs.create_session("u", manual(id=created["id"]))
    assert retry["id"] == created["id"] and len(db.list_plans("u")) == 2


def test_a_manual_session_joins_the_active_program(local_store):
    plan_id = from_draft(sessions=[session(day=5)])
    created = programs.create_session("u", manual())
    assert created["plan_id"] == plan_id and created["id"] in visible()
    assert program_ids() == {plan_id}


def test_the_first_manual_session_creates_an_active_program(local_store):
    created = programs.create_session("u", manual())
    assert created["plan_id"] == "default" and created["id"] in visible()


# ---- RLS ------------------------------------------------------------------------------------


def test_the_tables_of_the_domain_modules_have_row_security(local_store):
    plan_adaptation.ensure_schema()
    credits.ensure_schema()
    with local_store() as conn:
        for table in ("plan_adaptation", "ai_credit_use", "plan_session", "program_draft", "training_goal"):
            assert conn.execute("SELECT relrowsecurity FROM pg_class WHERE oid=%s::regclass", [table]).fetchone()[0], table
            assert not conn.execute(
                """SELECT 1 FROM information_schema.role_table_grants WHERE table_schema=current_schema()
                   AND table_name=%s AND grantee IN ('PUBLIC','anon','authenticated')""", [table]).fetchone(), table


# ---- 8. availability, credits and leases ----------------------------------------------------


def available(days=None, minutes=None, sessions=None):
    programs.save_constraints("u", {"expected_revision": 0, "available_days": days,
                                    "max_daily_minutes": minutes, "max_sessions_per_day": sessions})


def ai_session_draft(offset=2, minutes=None):
    return programs.create_draft("u", draft(source="ai", kind="session", inputs={
        "user_prompt": "Corsa", "start_date": day(offset), "sports": ["running"],
        **({"duration_minutes": minutes} if minutes else {}),
    }))


@pytest.mark.parametrize("limits", ["day", "sessions", "minutes"])
def test_a_generation_the_availability_forbids_reserves_no_credit(local_store, monkeypatch, limits):
    monkeypatch.setattr(programs.llm, "configured", lambda: True)
    seed(sessions=[session(day=2, minutes=60)])
    weekday = (TODAY + timedelta(days=2)).weekday()
    available(**{"day": {"days": [(weekday + 1) % 7]}, "sessions": {"sessions": 1}, "minutes": {"minutes": 60}}[limits])
    proposal = ai_session_draft()

    with pytest.raises(programs.PlanningError) as error:
        programs.begin_generation("u", proposal["id"], proposal["revision"])

    assert error.value.status == 409
    assert credits.used("u", "edits") == 0
    assert programs.get_draft("u", proposal["id"])["status"] == "draft"


def test_a_session_that_breaks_the_availability_is_refused_and_free(local_store, monkeypatch):
    available(minutes=30)
    proposal = ai_session_draft()
    monkeypatch.setattr(programs.llm, "configured", lambda: True)
    monkeypatch.setattr(programs.llm, "compose_session_variant",
                        lambda messages: json.dumps({"sessions": [session(day=2, minutes=90)]}))
    started = programs.begin_generation("u", proposal["id"], proposal["revision"])

    programs.generate_draft("u", proposal["id"], started["job_token"])

    assert programs.get_draft("u", proposal["id"])["status"] == "failed"
    assert credits.used("u", "edits") == 0


def window(constraints, busy=()):
    today = TODAY
    context = plan_rules.RuleContext(2, 180, 60, today)
    skeleton = plan_generator.plan_skeleton.build_skeleton(plan_generator.SkeletonInputs(
        # From the window's first week, as `generate` does: on a Sunday it is already the next one.
        start=plan_generator.window_dates(today)[0], effective_level=2, recent_weekly_minutes=180,
        recent_running_days=3, goal=None))
    return plan_generator.build_window(today=today, skeleton=skeleton, context=context, stored=[], days=[],
                                       bands=None, goal=None, constraints=constraints, busy=busy)


@pytest.mark.parametrize("constraints", [
    {"available_days": [1, 3]},
    {"available_days": [0, 2, 4, 6], "max_daily_minutes": 35},
    {"max_daily_minutes": 45, "max_sessions_per_day": 1},
])
def test_the_rules_plan_stays_inside_the_availability(constraints):
    built = window(constraints)
    sessions = plan_generator.compose_fallback(built)
    assert sessions and plan_generator.check(sessions, built) == []
    for item in sessions:
        if constraints.get("available_days") is not None:
            assert item.date.weekday() in constraints["available_days"]
        if constraints.get("max_daily_minutes") is not None:
            assert plan_generator.session_duration_minutes(item) <= constraints["max_daily_minutes"]


def test_the_rules_plan_takes_volume_off_when_few_days_bunch_the_load():
    today = date(2026, 12, 21)
    context = plan_rules.RuleContext(1, 60, 60, today)
    skeleton = plan_generator.plan_skeleton.build_skeleton(plan_generator.SkeletonInputs(
        start=today, effective_level=1, recent_weekly_minutes=60, recent_running_days=3, goal=None))
    built = plan_generator.build_window(today=today, skeleton=skeleton, context=context, stored=[], days=[],
                                        bands=None, goal=None, constraints={"available_days": [0, 1, 2]})
    assert plan_generator.check(plan_generator.compose_fallback(built), built)  # the usual volume is too much
    sessions = plan_generator._fallback_or_fail("u", built)
    assert sessions and {s.date.weekday() for s in sessions} <= {0, 1, 2}


def test_the_model_is_told_and_checked_against_the_availability():
    weekday = (TODAY + timedelta(days=2)).weekday()
    built = window({"available_days": [(weekday + 1) % 7]})
    proposal = [plan_generator.session_from_dict(session(day=2))]
    assert any("disponibil" in error for error in plan_generator.check(proposal, built))
    facts = json.loads(plan_generator.brief(built)[1]["content"])
    assert all(date.fromisoformat(d).weekday() == (weekday + 1) % 7
               for week in facts["settimane"] for d in week["giorni_disponibili"])


def test_a_day_filled_by_another_program_is_not_planned():
    busy = [plan_generator.session_from_dict(session(day=2, minutes=60))]
    built = window({"max_sessions_per_day": 1}, busy=busy)
    assert busy[0].date not in {s.date for s in plan_generator.compose_fallback(built)}
    assert plan_generator.check([plan_generator.session_from_dict(session(day=2))], built)


def test_a_dead_job_gives_its_credit_back_when_the_lease_ends(local_store):
    proposal = programs.create_draft("u", draft(source="ai", inputs={"sports": ["running"], "user_prompt": "x"}))
    programs.begin_generation("u", proposal["id"], proposal["revision"])
    assert credits.used("u", "plan") == 1
    with local_store() as conn:
        conn.execute("UPDATE program_draft SET updated_at=now()-interval '16 minutes'")
    assert credits.used("u", "plan") == 0
    credits.reserve("u", "plan")


def test_a_database_error_while_saving_the_result_frees_the_draft_and_the_credit(local_store, monkeypatch):
    import psycopg

    proposal = ai_session_draft()
    monkeypatch.setattr(programs.llm, "configured", lambda: True)
    monkeypatch.setattr(programs.llm, "compose_session_variant",
                        lambda messages: json.dumps({"sessions": [session(day=2)]}))
    started = programs.begin_generation("u", proposal["id"], proposal["revision"])
    save, calls = programs._save_draft, []

    def failing(cur, user_id, item):
        calls.append(item["status"])
        if len(calls) == 1:
            raise psycopg.OperationalError("connessione persa")
        return save(cur, user_id, item)

    monkeypatch.setattr(programs, "_save_draft", failing)

    assert programs.generate_draft("u", proposal["id"], started["job_token"]) is None
    assert programs.get_draft("u", proposal["id"])["status"] == "failed"
    assert credits.used("u", "edits") == 0


# ---- deadlock: two processes (or two backfills) preparing the history tables -----------------


def test_concurrent_history_schema_setup_does_not_deadlock(local_store):
    def boot(_):
        for _ in range(5):
            history.ensure_schema()

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(boot, range(4)))


# ---- checks ignore switched-off programs ----------------------------------------------------


@pytest.fixture
def two_programs(adaptation_store, monkeypatch):
    """A followed program with one easy run, and a switched-off one full of hard sessions."""
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    monkeypatch.setattr(routes_plan, "_zones", lambda user_id: None)
    on = seed(plan_id="on", sessions=[session(day=2, title="Fondo")])[0]
    off = seed(plan_id="off", sessions=[hard(3, title="Spenta A"), hard(4, title="Spenta B"), hard(5, title="Spenta C")])
    db.set_plan_active("u", "off", False)
    return TestClient(app), on, off


def test_validate_reads_only_followed_programs(two_programs, monkeypatch):
    client, on, _ = two_programs
    seen = []
    real = plan_rules.validate
    monkeypatch.setattr(plan_rules, "validate", lambda sessions, *a, **k: seen.extend(sessions) or real(sessions, *a, **k))
    assert client.post("/plan/validate").status_code == 200
    assert [s.title for s in seen] == ["Fondo"]


@pytest.mark.parametrize("path", ["move-check", "check-session"])
def test_a_switched_off_program_raises_no_warning(two_programs, path):
    client, on, _ = two_programs
    body = {"session_id": on["id"], "date": day(4)}
    if path == "check-session":
        body |= {"sport": "running", "title": "Ripetute", "steps": HARD_STEPS}
    response = client.post(f"/plan/{path}", json=body)
    assert response.status_code == 200, response.text
    assert response.json()["warnings"] == []


def test_a_switched_off_session_can_still_be_checked_alone(two_programs, monkeypatch):
    client, _, off = two_programs
    seen = {}
    real = move_check.check_move
    monkeypatch.setattr(move_check, "check_move", lambda **kw: seen.update(kw) or real(**kw))
    assert client.post("/plan/move-check", json={"session_id": off[0]["id"], "date": day(6)}).status_code == 200
    assert sorted(s["title"] for s in seen["stored"]) == ["Fondo", "Spenta A"]


@pytest.mark.parametrize(("which", "titles"), [("on", ["Fondo"]), ("off", ["Fondo", "Spenta A"])])
def test_a_variant_is_proposed_against_followed_programs(two_programs, monkeypatch, which, titles):
    client, on, off = two_programs
    target = on if which == "on" else off[0]
    seen = {}
    real = session_variant.generate_variant
    monkeypatch.setattr(session_variant, "generate_variant", lambda **kw: seen.update(kw) or real(**kw))
    monkeypatch.setattr(routes_plan.credits, "reserve_for",
                        lambda *a: (_ for _ in ()).throw(credits.QuotaExhausted("edits", datetime.now())))
    preset = next(iter(session_variant.VARIANT_PRESETS))
    response = client.post("/plan/session-variant", json={"session_id": target["id"], "preset": preset})
    assert response.status_code == 200, response.text
    assert sorted(s["title"] for s in seen["stored"]) == titles


# ---- the race's elevation travels in the YAML, and nothing is lost on the way ----------------


EVERYTHING = [
    {"date": day(3), "sport": "running", "title": "Ripetute", "description": "Salite: \"dure\"\nsu due righe",
     "priority": "key", "min_duration_minutes": 30, "steps": [
         {"type": "warmup", "duration_type": "time", "duration_value": 12.5,
          "target_hr": {"low": 120, "high": 140}, "note": "facile"},
         {"reps": 4, "steps": [
             {"type": "interval", "duration_type": "distance", "duration_value": 0.4,
              "target_pace": {"faster_sec_per_km": 225, "slower_sec_per_km": 235},
              "target_cadence": {"low": 170.5, "high": 180}},
             {"type": "rest", "duration_type": "time", "duration_value": 1.5},
         ]},
     ], "short_variant": SHORT, "is_short_active": True},
    {"date": day(4), "sport": "swimming", "title": "Vasche", "pool_length_m": 25, "steps": [
        {"type": "interval", "duration_type": "distance", "duration_value": 0.1, "stroke": "free", "equipment": "fins"}]},
    {"date": day(5), "sport": "calisthenics", "title": "Forza", "steps": [
        {"type": "interval", "duration_type": "reps", "duration_value": 6, "exercise": "PULL_UP"}]},
    {"date": day(6), "sport": "cycling", "title": "Bici", "steps": [
        {"type": "interval", "duration_type": "time", "duration_value": 45, "target_power": {"low": 180, "high": 210}}]},
]
RACE = {"race_date": day(90), "distance_km": 42.195, "name": "Trail del Mugello",
        "target_time_seconds": 16200, "elevation_gain_m": 1850}


def content(user, plan_id):
    server = {"id", "plan_id", "origin", "locked"}
    return [{k: v for k, v in s.items() if k not in server} for s in plan_store.list_sessions(user, plan_id=plan_id)]


@pytest.mark.parametrize("enriched", ["false", "true"])
def test_export_import_activate_loses_nothing(adaptation_store, monkeypatch, enriched):
    goal = programs.create_goal("u", {"type": "race", "sports": ["running"], "priority": "primary", **RACE})
    first = activate(reviewed("u", sessions=EVERYTHING, goal_id=goal["id"]), "u")["plan_id"]
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    exported = TestClient(app).get("/plan/export", params={"plan_id": first, "enriched": enriched})
    assert exported.status_code == 200, exported.text
    assert "elevation_gain_m: 1850" in exported.text

    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "w")
    second = import_yaml("w", text=exported.text)["plan_id"]
    assert content("w", second) == content("u", first)
    [copied] = programs.list_goals("w")
    assert {key: copied[key] for key in RACE} == RACE
    assert db.get_plan("w", plan_id=second).goal == db.get_plan("u", plan_id=first).goal


def test_an_import_fills_what_the_same_race_did_not_say(local_store):
    goal = programs.create_goal("u", {"type": "race", "sports": ["running"], "priority": "primary",
                                      "name": "Mia", "race_date": day(90), "distance_km": 21.1})
    text = goal_yaml("  elevation_gain_m: 600\n  target_time: '1:45:00'\n")
    plan_id = import_yaml(text=text)["plan_id"]
    [stored] = programs.list_goals("u")
    assert (stored["id"], stored["name"], stored["revision"]) == (goal["id"], "Mia", goal["revision"] + 1)
    assert (stored["elevation_gain_m"], stored["target_time_seconds"]) == (600, 6300)
    assert db.get_plan("u", plan_id=plan_id).goal["elevation_gain_m"] == 600


@pytest.mark.parametrize("value", ["-1", "'alto'", ".inf", "true"])
def test_an_unreadable_elevation_is_an_error(value):
    with pytest.raises(TrainingPlanValidationError) as error:
        parse_plan_text(goal_yaml(f"  elevation_gain_m: {value}\n"))
    assert "elevation_gain_m" in error.value.errors[0]
