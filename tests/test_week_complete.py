"""A week is complete when its planned sessions were done, not merely its days trained."""
from __future__ import annotations

from datetime import date, timedelta
from importlib import import_module

import pytest
from fastapi.testclient import TestClient

from training_plan import account, checkin, db, garmin_push, history, plan_store, programs
from training_plan import progress as pg_progress
from training_plan import weekly_summary as ws
from training_plan.api import routes_summary

from .test_account_profile_db import pg  # noqa: F401 - fixture
from .test_progress import planned, week
from .test_weekly_summary import AFTER, MONDAY, build
from .test_weekly_summary import planned as planned_run
from .test_weekly_summary import trained

app_module = import_module("training_plan.api.app")

DAYS = [MONDAY + timedelta(days=d) for d in (1, 3)]
PLAN = [planned_run(d) for d in DAYS]
IDS = {s["id"] for s in PLAN}


def test_other_activities_on_the_planned_days_do_not_complete_the_week():
    s = build(planned=PLAN, days=[trained(d) for d in DAYS], done_ids=set())
    assert (s.planned_sessions, s.planned_sessions_done) == (2, 0)
    said = " ".join([s.headline, *s.highlights, *s.point_lines, *s.badges])
    for claim in ("Tutti i", "tutti i", "Tutte le", "tutte le", "2 giorni su 2", "piano fatto", "Settimana completa"):
        assert claim not in said, said
    assert s.done_sessions == 2  # the summary still lists what was done
    facts = ws.facts(s)
    assert facts["sedute_pianificate_fatte"] == 0
    assert "settimana_completa" not in facts and "giorni_del_piano_allenati" not in facts


def test_the_planned_sessions_done_complete_the_week():
    s = build(planned=PLAN, days=[trained(d) for d in DAYS], done_ids=IDS)
    assert s.planned_sessions_done == 2
    assert "2 sedute su 2 del piano" in s.headline
    assert "Tutte le 2 sedute del piano fatte." in s.highlights
    assert "tutte le 2 sedute del piano fatte" in " ".join(s.point_lines)
    assert "Settimana completa" in s.badges


def test_one_session_left_is_said():
    s = build(planned=PLAN, days=[trained(d) for d in DAYS], done_ids={PLAN[0]["id"]})
    assert s.planned_sessions_done == 1
    assert "1 seduta su 2 del piano" in s.headline
    assert not [line for line in s.highlights if line.startswith("Tutte")]


def test_the_badge_wants_every_session_not_every_day():
    monday = week(1)
    plan = [planned(monday), planned(monday + timedelta(days=2))]
    days = [trained(monday), trained(monday + timedelta(days=2))]
    args = dict(today=AFTER + timedelta(days=1), days=days, planned=plan, checkins=[], reached_level=1)
    badge = lambda done: next(b for b in pg_progress.build_progress(**args, done_ids=done).badges if b.key == "settimana_completa")
    assert not badge({plan[0]["id"]}).earned
    assert badge({s["id"] for s in plan}).earned


@pytest.fixture
def api(pg, monkeypatch):  # noqa: F811
    garmin_push.ensure_schema()
    account.ensure_schema()
    checkin.ensure_schema()
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    return TestClient(app_module.app)


def test_the_routes_count_the_sessions_the_shared_rule_ticks_off(api):
    monday = date.today() - timedelta(days=date.today().weekday() + 7)
    db.ensure_plan("u", plan_id="on", name="on")
    plan_store.create_session("u", {"date": monday.isoformat(), "sport": "running", "title": "Corsa", "steps": []},
                              origin="import", plan_id="on")

    def state():
        summary = api.get("/summary/week", params={"monday": monday.isoformat()}).json()
        badges = {b["key"]: b["earned"] for b in api.get("/progress").json()["badges"]}
        return summary["planned_sessions"], summary["planned_sessions_done"], badges["settimana_completa"]

    history.save_activity("u", "manual", 1, monday, {"sport": "walking", "title": "Passeggiata", "duration_min": 40})
    assert state() == (1, 0, False)
    history.save_activity("u", "manual", 2, monday, {"sport": "running", "title": "Corsa", "duration_min": 40})
    assert state() == (1, 1, True)


# ---- a complete week is part of the streak ------------------------------------------------


@pytest.mark.parametrize("today", [MONDAY + timedelta(days=1), MONDAY + timedelta(days=2), AFTER], ids=["same day", "midweek", "finished"])
def test_a_week_completed_with_one_session_starts_the_streak(today):
    """The celebration says "N settimane di fila": a complete week can never make N zero."""
    day = DAYS[0]
    s = build(today=today, planned=[planned_run(day)], days=[trained(day)], done_ids={str(day)})
    assert (s.planned_sessions, s.planned_sessions_done) == (1, 1)
    assert s.streak_weeks == 1
    said = " ".join(s.highlights)
    assert "almeno 2 allenamenti" not in said, said
    assert "La serie comincia qui" in said


def test_a_complete_week_extends_the_streak_without_spending_a_token():
    earlier = [MONDAY - timedelta(weeks=w) + timedelta(days=d) for w in range(1, 5) for d in (1, 3)]
    day = DAYS[0]
    args = dict(
        today=AFTER, days=[*map(trained, earlier), trained(day)], planned=[planned_run(day)],
        checkins=[], reached_level=1,
    )
    done = pg_progress.build_progress(**args, done_ids={str(day)})
    assert (done.streak, done.tokens) == (5, 1)
    week_state = next(w for w in done.weeks if w.monday == MONDAY)
    assert not week_state.active and not week_state.token_spent
    # Without the session ticked off it is an ordinary inactive week: the token pays for it.
    missed = pg_progress.build_progress(**args, done_ids=set())
    assert (missed.streak, missed.tokens) == (4, 0)


def test_a_past_complete_week_keeps_the_streak_in_a_later_one():
    before = MONDAY - timedelta(weeks=1) + timedelta(days=1)
    s = build(today=MONDAY + timedelta(days=1), planned=[planned_run(before)], days=[trained(before)], done_ids={str(before)})
    assert s.streak_weeks == 1


def test_the_streak_wording_does_not_claim_two_sessions_every_week():
    before = [MONDAY - timedelta(weeks=1) + timedelta(days=1)]
    day = DAYS[0]
    plan = [planned_run(d) for d in (*before, day)]
    s = build(planned=plan, days=[trained(d) for d in (*before, day)], done_ids={p["id"] for p in plan})
    assert s.streak_weeks == 2
    assert "2ª settimana di fila." in s.highlights
    badge = next(b for b in pg_progress.build_progress(
        today=AFTER, days=[], planned=[], checkins=[], reached_level=1).badges if b.key == "serie_4")
    assert "piano completato" in badge.description


def test_the_celebration_never_reads_zero_through_the_routes(api):
    today = date.today()
    db.ensure_plan("u", plan_id="on", name="on")
    plan_store.create_session("u", {"date": today.isoformat(), "sport": "running", "title": "Corsa", "steps": []},
                              origin="import", plan_id="on")
    history.save_activity("u", "manual", 1, today, {"sport": "running", "title": "Corsa", "duration_min": 40})
    summary = api.get("/summary/week", params={"monday": today.isoformat()}).json()
    assert (summary["planned_sessions"], summary["planned_sessions_done"], summary["streak_weeks"]) == (1, 1, 1)
    assert api.get("/progress").json()["streak"] == 1


# ---- switched-off programs are excluded from every week ---------------------------------


def _week_of(back):
    return date.today() - timedelta(days=date.today().weekday(), weeks=back)


def _done_week(plan_id, back, number, **session):
    monday = _week_of(back)
    plan_store.create_session("u", {"date": monday.isoformat(), "sport": "running", "title": "Corsa",
                                    "steps": [], **session}, origin="import", plan_id=plan_id)
    history.save_activity("u", "manual", number, monday, {"sport": "running", "title": "Corsa", "duration_min": 20})


def _switch_off(plan_id):
    programs.toggle_program("u", plan_id, False)


def _state(api):
    body = api.get("/progress").json()
    badges = {b["key"] for b in body["badges"] if b["earned"]} & {"settimana_completa", "serie_4", "ascolti_il_corpo"}
    return body["streak"], body["tokens"], badges


def test_pausing_a_program_excludes_its_closed_weeks_but_keeps_activities(api):
    db.ensure_plan("u", plan_id="on", name="on")
    for back in range(1, 5):
        _done_week("on", back, back)
    assert _state(api) == (4, 0, {"settimana_completa", "serie_4"})

    _switch_off("on")

    assert _state(api) == (0, 0, set())
    for back in (1, 2):
        summary = api.get("/summary/week", params={"monday": _week_of(back).isoformat()}).json()
        assert summary["streak_weeks"] == 0
        assert (summary["planned_sessions"], summary["planned_sessions_done"], summary["done_sessions"]) == (0, 0, 1)


def test_the_running_week_of_a_program_switched_off_does_not_count(api):
    db.ensure_plan("u", plan_id="on", name="on")
    _done_week("on", 0, 1)
    assert _state(api)[0] == 1
    _switch_off("on")
    assert _state(api)[0] == 0


def test_a_program_switched_off_never_followed_completes_nothing(api):
    db.ensure_plan("u", plan_id="on", name="on")
    plan_store.create_session("u", {"date": _week_of(1).isoformat(), "sport": "running", "title": "Corsa",
                                    "steps": []}, origin="import", plan_id="on")
    _switch_off("on")
    assert _state(api) == (0, 0, set())


def test_closed_week_and_narrative_follow_the_active_programs(api, monkeypatch):
    for plan_id in ("done", "missed"):
        db.ensure_plan("u", plan_id=plan_id, name=plan_id)
    for back in range(2, 6):  # four active weeks earn one salva-serie token
        for offset in (1, 3):
            day = _week_of(back) + timedelta(days=offset)
            history.save_activity("u", "manual", back * 10 + offset, day,
                                  {"sport": "running", "title": "Corsa", "duration_min": 30})
    monday = _week_of(1)
    _done_week("done", 1, 100)
    plan_store.create_session("u", {"date": (monday + timedelta(days=2)).isoformat(),
                                    "sport": "running", "title": "Corsa", "steps": []},
                              origin="import", plan_id="missed")

    narrative_facts = []
    monkeypatch.setattr(routes_summary.llm, "write_summary_narrative", narrative_facts.append)
    params = {"monday": monday.isoformat()}

    def check(planned, done, streak, tokens, badge):
        summary = api.get("/summary/week", params=params)
        narrative = api.get("/summary/week/narrative", params=params)
        assert summary.status_code == narrative.status_code == 200
        body = summary.json()
        assert (body["planned_sessions"], body["planned_sessions_done"], body["done_sessions"]) == (planned, done, 1)
        assert body["streak_weeks"] == streak
        assert ("Settimana completa" in body["badges"]) is badge
        assert _state(api) == (streak, tokens, {"serie_4", "settimana_completa"} if badge else {"serie_4"})
        assert narrative.json()["text"] == body["headline"]
        facts = narrative_facts[-1]
        assert (facts["sedute_pianificate"], facts["sedute_pianificate_fatte"], facts["allenamenti_fatti"]) == (planned, done, 1)
        assert facts["settimane_di_fila"] == streak

    check(2, 1, 4, 0, False)
    _switch_off("missed")
    check(1, 1, 5, 1, True)
    _switch_off("done")
    check(0, 0, 4, 0, False)


def test_paused_history_is_not_a_plan_for_today(api):
    db.ensure_plan("u", plan_id="on", name="on")
    _done_week("on", 1, 1)
    _switch_off("on")
    assert "piano" not in api.get("/progress").json()["mascot"]["sentence"]


def test_pausing_excludes_the_planned_hard_session_from_the_smart_choice_badge(api):
    db.ensure_plan("u", plan_id="on", name="on")
    hard = [{"reps": 6, "steps": [{"type": "interval", "duration_type": "time", "duration_value": 10}]}]
    checkin.save("u", checkin.CheckIn(_week_of(1), "stanco", "giusta"), today=_week_of(1))
    _done_week("on", 1, 1, title="Ripetute", steps=hard)
    assert "ascolti_il_corpo" in _state(api)[2]
    _switch_off("on")
    assert "ascolti_il_corpo" not in _state(api)[2]


@pytest.mark.parametrize("done", [1, 0], ids=["after a complete week", "after nothing"])
def test_an_empty_week_is_never_called_active(done):
    day = DAYS[0]
    monday = MONDAY + timedelta(weeks=1)
    earlier = [trained(MONDAY + timedelta(days=d)) for d in (1, 3)]
    s = build(monday=monday, today=monday, planned=[planned_run(day)] if done else [],
              days=[trained(day)] if done else earlier, done_ids={str(day)} if done else set())
    assert s.streak_weeks == 1
    said = " ".join(s.highlights)
    assert "Settimana attiva" not in said and "La serie comincia qui" not in said, said
    assert "Serie a 1 settimana: questa si aggiunge" in said
