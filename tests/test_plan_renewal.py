"""The path to the goal and its automatic renewal, on a real local PostgreSQL with a fake
clock and a fake model. See `training_plan/renewal.py`."""
import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import pytest

from training_plan import db, llm, plan_adaptation, plan_generator, plan_limits, plan_rules, plan_store, programs, renewal
from training_plan.api import routes_coach
from training_plan.api.app import _migrate_schema
from training_plan.models import race_phase

from .test_programs import local_store  # noqa: F401 - fixture

START = date(2027, 1, 4)  # a Monday
TODAY0 = START - timedelta(days=1)
RACE = START + timedelta(weeks=16) - timedelta(days=1)  # the Sunday of the 16th week


def noon(day):
    return datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc)


class Clock:
    day = TODAY0


@pytest.fixture
def store(local_store, monkeypatch):  # noqa: F811
    _migrate_schema()
    clock = Clock()
    monkeypatch.setattr(programs, "_today", lambda: clock.day)
    monkeypatch.setattr(routes_coach, "_zones", lambda user_id: None)
    monkeypatch.setattr(routes_coach, "coach_state", lambda user_id, *a, **k: None)
    monkeypatch.setattr(programs, "calendar_changed", lambda user_id: None)
    clock.connect = local_store
    return clock


def fake_model(messages):
    """A model that reads the limits it is given and writes easy runs inside them."""
    facts = json.loads(messages[1]["content"])
    sessions = []
    for week in facts["settimane"]:
        days = week["giorni_disponibili"]
        count = min(week["giorni_di_corsa_max"], len(days))
        if not count or week["minuti_da_pianificare"] < 20:
            continue
        picked = [days[int(k * len(days) / count)] for k in range(count)]
        minutes = min(week["lungo_max_minuti"], week["minuti_da_pianificare"] // count)
        sessions += [{"date": day, "sport": "running", "title": f"Corsa {minutes}'",
                      "steps": [{"type": "interval", "duration_type": "time", "duration_value": minutes}]}
                     for day in picked if minutes >= 20]
    return json.dumps({"sessions": sessions})


def run(day, minutes, user="u", n=[0]):
    n[0] += 1
    with db.connect() as conn:
        conn.execute("INSERT INTO activity(user_id,source,activity_id,day,sport,title,duration_min) "
                     "VALUES(%s,'garmin',%s,%s,'running','Corsa',%s)", [user, n[0], day, minutes])


def history_before(user="u"):
    for week in range(1, 5):
        monday = START - timedelta(weeks=week)
        for offset, minutes in ((1, 40), (3, 40), (6, 60)):
            run(monday + timedelta(days=offset), minutes, user)


def synced(day, user="u"):
    """The activities of `user` were read from the watch on `day`."""
    with db.connect() as conn:
        conn.execute("""INSERT INTO backfill_progress(user_id,task,done,updated_at)
                        VALUES(%s,'garmin_activities',TRUE,%s)
                        ON CONFLICT(user_id,task) DO UPDATE SET updated_at=EXCLUDED.updated_at""", [user, noon(day)])


def set_mode(mode, user="u"):
    with db.connect() as conn:
        conn.execute("INSERT INTO athlete_profile(user_id,adaptation_mode) VALUES(%s,%s) "
                     "ON CONFLICT(user_id) DO UPDATE SET adaptation_mode=EXCLUDED.adaptation_mode", [user, mode])


def start_program(user="u", race=RACE, days=(0, 2, 4, 6), mode="automatico", constraints=True):
    """The real road: goal, availability, AI draft (the rules write it, no model), activation."""
    set_mode(mode, user)
    goal = programs.create_goal(user, {"type": "race", "name": "Mezza", "race_date": race.isoformat(),
                                       "distance_km": 21.1, "sports": ["running"]}) if race else None
    if constraints:
        programs.save_constraints(user, {"expected_revision": 0, "available_days": list(days),
                                         "max_daily_minutes": None, "max_sessions_per_day": 1})
    draft = programs.create_draft(user, {
        "name": "Programma", "source": "ai", "kind": "program", "mode": "new",
        "goal_id": goal["id"] if goal else None, "inputs": {"sports": ["running"], "user_prompt": "vai"}})
    job = programs.begin_generation(user, draft["id"], draft["revision"])
    programs.generate_draft(user, draft["id"], job["job_token"])
    draft = programs.get_draft(user, draft["id"])
    checked = programs.validate_draft(user, draft["id"], draft["revision"])
    return programs.activate_draft(user, draft["id"], checked["revision"], checked["validation"]["token"],
                                   True)["plan_id"]


def sessions_of(plan_id, user="u"):
    return plan_store.list_sessions(user, plan_id=plan_id)


def minutes_of(session):
    return plan_generator._running_minutes(plan_generator.session_from_dict(session))


def renew(store, day, compose=fake_model, user="u"):
    store.day = day
    return renewal.renew_user(user, today=day, now=noon(day), compose=compose)


def covered(plan_id, user="u"):
    return renewal.get(user, plan_id)["covered_until"]


def credits_used(store):
    with store.connect() as conn:
        return conn.execute("SELECT count(*) FROM ai_credit_use").fetchone()[0]


# ---- the path ------------------------------------------------------------------------------


def test_the_whole_path_to_the_race_is_saved_with_the_program(store):
    history_before()
    plan_id = start_program()
    weeks = db.get_skeleton("u", plan_id=plan_id)["weeks"]
    assert [w["monday"] for w in weeks] == [(START + timedelta(weeks=k)).isoformat() for k in range(16)]
    assert [w["phase"] for w in weeks][-2:] == ["scarico", "gara"]
    assert covered(plan_id) == START + timedelta(days=20)
    assert max(s["date"] for s in sessions_of(plan_id)) <= covered(plan_id).isoformat()


def test_a_program_with_no_race_has_a_path_twelve_weeks_ahead_and_it_goes_on(store):
    history_before()
    plan_id = start_program(race=None)
    assert len(db.get_skeleton("u", plan_id=plan_id)["weeks"]) == renewal.FITNESS_HORIZON_WEEKS
    for offset in range(1, 7 * 16):
        day = TODAY0 + timedelta(days=offset)
        renew(store, day)
        assert covered(plan_id) >= day + timedelta(days=renewal.THRESHOLD_DAYS - 1)
    last_week = db.get_skeleton("u", plan_id=plan_id)["weeks"][-1]["monday"]
    assert date.fromisoformat(last_week) + timedelta(days=6) >= covered(plan_id)


# ---- the renewal ---------------------------------------------------------------------------


def test_nothing_is_written_while_ten_days_are_ahead(store):
    history_before()
    plan_id = start_program()
    before = sessions_of(plan_id)
    day = covered(plan_id) - timedelta(days=renewal.THRESHOLD_DAYS)
    assert [o.kind for o in renew(store, day)] == ["not_due"]
    assert sessions_of(plan_id) == before


def test_the_next_weeks_are_appended_without_touching_anything_or_using_a_credit(store):
    history_before()
    plan_id = start_program()
    mine = programs.create_session("u", {"date": (covered(plan_id) + timedelta(days=3)).isoformat(),
                                         "sport": "running", "title": "La mia", "plan_id": plan_id,
                                         "steps": [{"type": "interval", "duration_type": "time",
                                                    "duration_value": 30}]})
    db.ensure_plan("u", plan_id="yaml", name="Importato")
    other = plan_store.create_session("u", {"date": (covered(plan_id) + timedelta(days=5)).isoformat(),
                                            "sport": "strength_training", "title": "Palestra", "steps": []},
                                      origin="import", plan_id="yaml")
    before = {s["id"]: s for s in plan_store.list_sessions("u")}
    spent, was = credits_used(store), covered(plan_id)
    day = was - timedelta(days=9)

    assert [o.kind for o in renew(store, day)] == ["applied"]

    after = {s["id"]: s for s in plan_store.list_sessions("u")}
    assert {key: after[key] for key in before} == before
    added = [s for key, s in after.items() if key not in before]
    assert added and all(s["plan_id"] == plan_id and s["origin"] == "ai" and s["date"] > was.isoformat() for s in added)
    assert mine["date"] not in {s["date"] for s in added} and other["date"] not in {s["date"] for s in added}
    assert covered(plan_id) >= day + timedelta(days=15) and covered(plan_id).weekday() == 6
    assert credits_used(store) == spent
    applied = plan_adaptation.current("u", day)
    assert applied["status"] == "applied" and applied["events"][0]["kind"] == "rinnovo"
    assert [o.kind for o in renew(store, day)] == ["not_due"]


def test_an_imported_program_is_never_renewed(store):
    db.ensure_plan("u", plan_id="yaml", name="Importato")
    plan_store.create_session("u", {"date": START.isoformat(), "sport": "running", "title": "Da file", "steps": []},
                              origin="import", plan_id="yaml")
    assert renew(store, START) == []
    assert len(plan_store.list_sessions("u")) == 1


def test_a_paused_program_waits_and_resumes_from_tomorrow(store):
    history_before()
    plan_id = start_program()
    programs.toggle_program("u", plan_id, False)
    count = len(sessions_of(plan_id))
    later = covered(plan_id) + timedelta(days=15)
    assert [o.kind for o in renew(store, later)] == ["paused"]
    assert len(sessions_of(plan_id)) == count
    with db.connect() as conn:
        conn.execute("UPDATE user_training_plan SET is_active=TRUE WHERE user_id='u'")
    old = {s["id"] for s in sessions_of(plan_id)}
    assert [o.kind for o in renew(store, later)] == ["applied"]
    added = [s["date"] for s in sessions_of(plan_id) if s["id"] not in old]
    assert min(added) > later.isoformat() and min(added) <= (later + timedelta(days=4)).isoformat()


def test_it_stops_at_the_race(store):
    history_before()
    plan_id = start_program(race=START + timedelta(days=34))
    race = START + timedelta(days=34)
    for offset in range(1, 45):
        renew(store, TODAY0 + timedelta(days=offset))
    dates = [s["date"] for s in sessions_of(plan_id)]
    assert max(dates) == race.isoformat() and covered(plan_id) == race
    assert sum(s["title"].startswith("Gara") for s in sessions_of(plan_id)) == 1
    assert renewal.get("u", plan_id)["status"] == "done"


def test_in_proposal_mode_the_user_is_asked_first(store):
    history_before()
    plan_id = start_program(mode="proposta")
    before = sessions_of(plan_id)
    day = covered(plan_id) - timedelta(days=9)
    assert [o.kind for o in renew(store, day)] == ["proposed"]
    assert sessions_of(plan_id) == before
    assert [o.kind for o in renew(store, day)] == ["waiting"]
    pending = plan_adaptation.current("u", day)
    assert pending["status"] == "pending" and pending["changes"]
    accepted = plan_adaptation._answer("u", str(pending["id"]), "accept", day)
    assert accepted["status"] == "applied"
    assert len(sessions_of(plan_id)) > len(before) and covered(plan_id) >= day + timedelta(days=15)


def test_a_refused_proposal_comes_back_and_is_said_when_days_run_out(store):
    history_before()
    plan_id = start_program(mode="proposta")
    day = covered(plan_id) - timedelta(days=9)
    renew(store, day)
    pending = plan_adaptation.current("u", day)
    plan_adaptation._answer("u", str(pending["id"]), "reject", day, noon(day))
    assert [o.kind for o in renew(store, day + timedelta(days=1))] == ["busy"]
    synced(day)  # the watch works: what is said here is about the renewal only
    assert renewal.notice("u", day) is None
    synced(day + timedelta(days=4))
    assert [o.kind for o in renew(store, day + timedelta(days=4))] == ["proposed"]
    late = covered(plan_id) - timedelta(days=3)
    assert "conferma le prossime settimane" in renewal.notice("u", late)


def test_an_applied_renewal_can_be_undone_and_is_then_asked(store):
    history_before()
    plan_id = start_program()
    before, was = sessions_of(plan_id), covered(plan_id)
    day = was - timedelta(days=9)
    renew(store, day)
    applied = plan_adaptation.current("u", day)
    assert plan_adaptation._answer("u", str(applied["id"]), "undo", day, noon(day))["status"] == "undone"
    assert sessions_of(plan_id) == before and covered(plan_id) == was
    synced(day + timedelta(days=4))
    assert [o.kind for o in renew(store, day + timedelta(days=4))] == ["proposed"]


def test_a_failure_is_retried_and_said_when_few_days_are_left(store, monkeypatch):
    history_before()
    plan_id = start_program()
    day = covered(plan_id) - timedelta(days=3)
    real = plan_generator.compose_rules

    def broken(window):
        raise plan_generator.GenerationFailed(["niente spazio"])

    monkeypatch.setattr(plan_generator, "compose_rules", broken)
    assert [o.kind for o in renew(store, day, compose=lambda m: None)] == ["failed"]
    row = renewal.get("u", plan_id)
    assert row["attempts"] == 1 and row["lease_token"] is None
    assert "non sono riuscito a scrivere le prossime settimane" in renewal.notice("u", day)
    assert [o.kind for o in renew(store, day)] == ["busy"]  # not before the retry time
    monkeypatch.setattr(plan_generator, "compose_rules", real)
    later = noon(day) + timedelta(hours=1)
    assert [o.kind for o in renewal.renew_user("u", today=day, now=later, compose=lambda m: None)] == ["applied"]
    synced(day)
    assert renewal.notice("u", day) is None


def test_old_ai_programs_are_attached_only_when_goal_and_availability_are_known(store):
    history_before()
    plan_id = start_program()
    with db.connect() as conn:
        conn.execute("DELETE FROM plan_renewal")
    day = START + timedelta(days=12)
    assert [o.kind for o in renew(store, day)] == ["applied"]

    history_before("v")
    store.day = TODAY0
    unknown = start_program("v", constraints=False)
    with db.connect() as conn:
        conn.execute("DELETE FROM plan_renewal WHERE user_id='v'")
    before = sessions_of(unknown, "v")
    assert [o.kind for o in renew(store, day, user="v")] == ["proposed"]
    assert sessions_of(unknown, "v") == before
    pending = plan_adaptation.current("v", day)
    plan_adaptation._answer("v", str(pending["id"]), "reject", day, noon(day))
    assert renew(store, day + timedelta(days=8), user="v") == []
    assert renewal.get("v", unknown)["status"] == "off"


def test_an_old_program_is_recognised_from_the_draft_that_created_it(store):
    history_before()
    plan_id = start_program()
    with db.connect() as conn:
        conn.execute("DELETE FROM plan_renewal")
        conn.execute("UPDATE user_training_plan SET skeleton=NULL")
    far = plan_store.create_session("u", {"date": (START + timedelta(days=90)).isoformat(), "sport": "running",
                                          "title": "Lontana", "steps": []}, origin="manual", plan_id=plan_id)
    renewal.adopt("u", START)
    row = renewal.get("u", plan_id)
    assert row and row["status"] == "on" and row["config"]["user_prompt"] == "vai"
    assert row["covered_until"].isoformat() < far["date"]


def test_deleting_the_program_forgets_its_renewal(store):
    history_before()
    plan_id = start_program()
    db.delete_plan("u", plan_id)
    assert renewal.get("u", plan_id) is None


# ---- 16 weeks to the race ------------------------------------------------------------------


def check_calendar(plan_id, *, user="u"):
    sessions = sessions_of(plan_id, user)
    keys = [(s["date"], s["sport"]) for s in sessions]
    assert len(keys) == len(set(keys)), "doppioni"
    weeks = db.get_skeleton(user, plan_id=plan_id)["weeks"]
    assert [w["monday"] for w in weeks] == [(START + timedelta(weeks=k)).isoformat() for k in range(16)]
    race = plan_generator.goal_from_dict(db.current_goal(user, plan_id=plan_id))
    for index, week in enumerate(weeks):
        monday = date.fromisoformat(week["monday"])
        expected = "gara" if index == 15 else "scarico" if index == 14 else race_phase(race, monday)
        assert week["phase"] == expected, week["monday"]
        written = sum(minutes_of(s) for s in sessions
                      if 0 <= (date.fromisoformat(s["date"]) - monday).days < 7 and s["date"] != RACE.isoformat())
        assert written <= week["target_minutes"] * plan_generator.WEEK_HIGH + 1, (week["monday"], written)
    check_loads(sessions)
    planned = [plan_generator.session_from_dict(s) for s in sessions if s["date"] != RACE.isoformat()]
    level = db.get_skeleton(user, plan_id=plan_id)["inputs"]["effective_level"]
    # What the athlete was running when the program started (`history_before`).
    broken = plan_rules.validate(planned, plan_rules.RuleContext(level, 140.0, 60.0, TODAY0))
    assert not [v.message for v in broken
                if v.key in ("volume_growth", "hard_in_a_row", "hard_after_long", "hard_per_week", "rest_days")]


def check_loads(sessions, *, race=RACE):
    """Seven days against the 28 before them, and each week's longest run against the eight
    weeks before it, on the whole written calendar and what was run before it."""
    minutes: dict[date, float] = {}
    for week in range(1, 9):
        monday = START - timedelta(weeks=week)
        for offset, value in ((1, 40), (3, 40), (6, 60)):
            minutes[monday + timedelta(days=offset)] = value
    for s in sessions:
        day = date.fromisoformat(s["date"])
        if day != race:
            minutes[day] = minutes.get(day, 0.0) + minutes_of(s)
    first, last = START, max(minutes)
    worst = 0.0
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        ratio, acute, chronic = plan_limits.calculate_rolling_acwr(minutes, day)
        worst = max(worst, ratio or 0.0)
        assert ratio is None or ratio < plan_limits.ACWR_EXCESSIVE, (day, ratio, acute, chronic)
    monday = START
    while monday <= last:
        week = max((minutes.get(monday + timedelta(days=k), 0.0) for k in range(7)), default=0.0)
        before = max((minutes.get(monday - timedelta(days=k), 0.0) for k in range(1, 57)), default=0.0)
        assert week <= max(before * 1.15, before + plan_rules.MIN_LONG_RUN_STEP) + 1, (monday, week, before)
        monday += timedelta(weeks=1)
    return worst


def simulate(store, *, behaviour="does", compose=fake_model, processes=1, user="u"):
    history_before(user)
    plan_id = start_program(user)
    spent = credits_used(store)
    absent = range(29, 50) if behaviour == "absent" else ()
    kinds = []
    pool = ThreadPoolExecutor(processes)
    for offset in range(1, (RACE - TODAY0).days + 1):
        day = store.day = TODAY0 + timedelta(days=offset)
        synced(day, user)
        known = {s["id"]: s for s in sessions_of(plan_id, user)}
        # The periodic job runs every day whether or not the app is opened.
        results = list(pool.map(
            lambda _: renewal.run_due(today=day, now=noon(day), compose=compose), range(processes)))
        kinds += [o.kind for outcomes in results for o in outcomes]
        if any(o.kind == "failed" for outcomes in results for o in outcomes):
            print(day, renewal.get(user, plan_id)["last_error"])
        now = {s["id"]: s for s in sessions_of(plan_id, user)}
        assert {key: now[key] for key in known} == known, f"modificata una seduta il {day}"
        assert covered(plan_id, user) >= min(RACE, day + timedelta(days=renewal.THRESHOLD_DAYS - 1)), day
        # Never a week without anything, from this one to the last written.
        filled = {date.fromisoformat(s["date"]) - timedelta(days=date.fromisoformat(s["date"]).weekday())
                  for s in now.values()}
        monday = day - timedelta(days=day.weekday()) + timedelta(weeks=1)
        while monday <= covered(plan_id, user):
            assert monday in filled, f"settimana vuota dal {monday}, il {day}"
            monday += timedelta(weeks=1)
        assert day >= RACE or any(s["date"] > day.isoformat() for s in now.values()), f"calendario vuoto il {day}"
        if behaviour == "does" or (behaviour == "absent" and offset not in absent):
            for session in now.values():
                if session["date"] == day.isoformat():
                    run(day, minutes_of(session) or 1, user)
    check_calendar(plan_id, user=user)
    assert "failed" not in kinds
    assert credits_used(store) == spent  # no renewal ever uses one
    return plan_id, kinds


def weekly(plan_id, user="u"):
    return [round(sum(minutes_of(s) for s in sessions_of(plan_id, user)
                      if 0 <= (date.fromisoformat(s["date"]) - START - timedelta(weeks=k)).days < 7
                      and s["date"] != RACE.isoformat())) for k in range(16)]


def test_sixteen_weeks_for_someone_who_does_everything(store):
    plan_id, kinds = simulate(store)
    volume = weekly(plan_id)
    print("fa tutto", kinds.count("applied"), volume)
    assert max(volume[8:14]) > max(volume[:3]), volume  # it actually builds
    assert volume[14] < max(volume) and volume[15] < volume[14]


def test_sixteen_weeks_for_someone_who_skips_everything(store):
    plan_id, kinds = simulate(store, behaviour="skips")
    volume = weekly(plan_id)
    print("salta", kinds.count("applied"), volume)
    assert max(volume[6:]) <= 110, volume  # volume does not grow on training never done


def test_sixteen_weeks_with_three_weeks_without_opening_the_app(store):
    plan_id, kinds = simulate(store, behaviour="absent")
    print("assente", kinds.count("applied"), weekly(plan_id))


def test_sixteen_weeks_with_the_model_unavailable(store, monkeypatch):
    monkeypatch.setattr(llm, "configured", lambda: True)
    monkeypatch.setattr(llm, "compose_plan", lambda messages: None)
    plan_id, kinds = simulate(store, compose=None)
    volume = weekly(plan_id)
    print("senza AI", kinds.count("applied"), volume)
    assert max(volume[8:14]) > max(volume[:3]), volume


def test_sixteen_weeks_with_two_processes_at_once(store):
    calls = []

    def slow(messages):
        calls.append(1)
        time.sleep(0.05)
        return fake_model(messages)

    plan_id, kinds = simulate(store, compose=slow, processes=2)
    print("due processi", kinds.count("applied"), kinds.count("busy"), len(calls), weekly(plan_id))
    assert 0 < len(calls) <= kinds.count("applied")  # the model is never asked twice for a window


def test_sixteen_weeks_at_the_highest_level_with_quality_sessions(store):
    with db.connect() as conn:
        conn.execute("INSERT INTO athlete_profile(user_id,reached_level) VALUES('u',3)")
    plan_id, kinds = simulate(store, compose=lambda messages: None)
    quality = [s for s in sessions_of(plan_id)
               if plan_rules.session_kind(plan_generator.session_from_dict(s)) == plan_rules.KIND_QUALITY]
    print("livello 3", kinds.count("applied"), len(quality), weekly(plan_id))
    assert db.get_skeleton("u", plan_id=plan_id)["inputs"]["effective_level"] == 3 and quality


def test_sixteen_weeks_without_any_recorded_activity_follow_the_program(store):
    plan_id = start_program()
    for offset in range(1, (RACE - TODAY0).days + 1):
        day = TODAY0 + timedelta(days=offset)
        assert "failed" not in [o.kind for o in renew(store, day)]
        assert covered(plan_id) >= min(RACE, day + timedelta(days=renewal.THRESHOLD_DAYS - 1))
    volume = weekly(plan_id)
    print("senza storico", volume)
    assert max(volume[8:14]) > max(volume[:3]), volume  # nothing connected is not nothing done
    planned = [plan_generator.session_from_dict(s) for s in sessions_of(plan_id) if s["date"] != RACE.isoformat()]
    broken = plan_rules.validate(planned, plan_rules.RuleContext(1, None, None, TODAY0))
    assert not [v.message for v in broken
                if v.key in ("volume_growth", "hard_in_a_row", "hard_after_long", "hard_per_week", "rest_days")]


def test_the_server_off_for_three_weeks_resumes_from_tomorrow(store):
    history_before()
    plan_id = start_program()
    back = covered(plan_id) + timedelta(days=12)
    old = {s["id"] for s in sessions_of(plan_id)}
    assert [o.kind for o in renew(store, back)] == ["applied"]
    added = [s["date"] for s in sessions_of(plan_id) if s["id"] not in old]
    assert back.isoformat() < min(added) <= (back + timedelta(days=4)).isoformat()


# ---- preview, API and the periodic job -----------------------------------------------------


def row_counts(store):
    with store.connect() as conn:
        names = [r[0] for r in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname=current_schema()")]
        return {name: conn.execute(f'SELECT count(*) FROM "{name}"').fetchone()[0] for name in names}


def test_the_preview_writes_nothing_uses_no_credit_and_no_model(store, monkeypatch):
    monkeypatch.setattr(llm, "compose_plan", lambda messages: pytest.fail("nessun modello"))
    before = row_counts(store)
    out = renewal.preview("new", {
        "distance_km": 10.0, "race_date": RACE, "weekly_minutes": 120, "runs_per_week": 3,
        "recent_time": {"distance_km": 5.0, "seconds": 1500, "date": date(2026, 12, 20)}, "available_days": [1, 3, 5],
        "weekday_minutes": 40, "weekend_minutes": 90, "injuries": [], "experience": "1_3_anni"}, today=TODAY0)
    assert row_counts(store) == before
    assert out["basis"] == "dichiarato" and out["level"] == 2 and out["paces_source"] == "tempo_recente"
    # An hour at Riegel's pace from 5 km in 25:00 is about 5:15 per km.
    assert out["paces"]["threshold"].startswith("5:")
    assert len(out["weeks"]) == 16 and out["weeks"][-1]["phase"] == "gara"
    assert out["first_week"]
    for item in out["first_week"]:
        day = date.fromisoformat(item["date"])
        assert day.weekday() in (1, 3, 5) and minutes_of(item) <= (90 if day.weekday() >= 5 else 40) + 1
        assert any(step.get("target_pace") for step in item["steps"] if "reps" not in step)


def test_the_preview_without_history_times_or_race_is_by_duration(store):
    out = renewal.preview("new", {"weekly_minutes": None, "runs_per_week": None, "injuries": ["ginocchio"]},
                          today=TODAY0)
    assert out["paces"] is None and out["level"] == 1 and len(out["weeks"]) == renewal.FITNESS_HORIZON_WEEKS
    assert all(week["quality_sessions"] == 0 for week in out["weeks"][:4])
    assert any("infortunio" in note for note in out["notes"])
    with pytest.raises(programs.PlanningError, match="20 minuti"):
        renewal.preview("new", {"weekday_minutes": 10, "weekend_minutes": 10}, today=TODAY0)


@pytest.fixture
def client(store, monkeypatch):
    from fastapi.testclient import TestClient

    from training_plan.api import app

    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    return TestClient(app)


def test_the_api_shows_the_path_and_the_renewal(store, client):
    history_before()
    plan_id = start_program()
    path = client.get("/plan/skeleton", params={"plan_id": plan_id}).json()
    assert len(path["weeks"]) == 16 and path["weeks"][-1]["phase_label"] == "Settimana della gara"
    assert path["race_date"] == RACE.isoformat() and path["detailed_until"] == covered(plan_id).isoformat()
    listed = client.get("/plan/list").json()["plans"][0]["renewal"]
    assert listed == {"status": "on", "detailed_until": covered(plan_id).isoformat(),
                      "race_date": RACE.isoformat(), "message": None}
    preview = client.post("/plan/path-preview", json={"distance_km": 10, "race_date": RACE.isoformat()})
    assert preview.status_code == 200, preview.text
    assert client.post("/plan/path-preview", json={"distance_km": 10}).status_code == 422


def test_opening_the_app_renews(store, client, monkeypatch):
    history_before()
    plan_id = start_program()
    was = covered(plan_id)
    store.day = was - timedelta(days=9)
    response = client.post("/plan/adaptation/check")
    assert response.status_code == 200, response.text
    assert covered(plan_id) > was


def test_the_periodic_job_can_be_turned_off(monkeypatch):
    monkeypatch.setenv("PASSO_PLAN_RENEWAL", "off")
    assert renewal.start_background() is None
    monkeypatch.delenv("PASSO_PLAN_RENEWAL")
    monkeypatch.setattr(renewal, "run_due", lambda: pytest.fail("parte solo dopo l'attesa iniziale"))
    stop = renewal.start_background()
    assert stop is not None
    stop.set()
