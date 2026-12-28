"""A week is complete when its planned sessions were done, not merely its days trained."""
from __future__ import annotations

from datetime import date, timedelta
from importlib import import_module

import pytest
from fastapi.testclient import TestClient

from training_plan import account, checkin, db, garmin_push, history, plan_store
from training_plan import progress as pg_progress
from training_plan import weekly_summary as ws
from training_plan.api import routes_progress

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
