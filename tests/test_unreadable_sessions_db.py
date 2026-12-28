"""A stored session whose steps cannot be read: it stays on screen without them, with a notice,
can be edited and deleted, never takes the rest down and is never rewritten on its own."""

import importlib
import logging
import os
import re
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from training_plan import db, garmin_push, plan_adaptation, plan_store
from training_plan.api import auth

from .test_garmin_push import FakeSync

api_app = importlib.import_module("training_plan.api.app")
USER = "unreadable-sessions"
TODAY = date.today()
RUNBOOK = Path(__file__).parents[1] / "docs" / "RILASCIO_DB_FIRST.md"

STEP = {"type": "interval", "duration_type": "time", "duration_value": 20}


def step(**changes):
    return [{**STEP, **changes}]


# Everything here reaches `steps` unchecked: a58dfed stored any text as type and unit, any
# number of repetitions, any pace, and copied the old JSON array as it was.
BROKEN_STEPS = {
    "no-type": [{"duration_type": "time", "duration_value": 5}],
    "unknown-type": step(type="sprint"),
    "unknown-unit": step(duration_type="laps"),
    "null-type": step(type=None),
    "null-duration": step(duration_value=None),
    "text-duration": step(duration_value="venti"),
    "negative-duration": step(duration_value=-1),
    "enormous-duration": step(duration_value=10**400),
    "object-instead-of-list": {"type": "interval"},
    "text-instead-of-list": "20 minuti",
    "number-instead-of-list": 7,
    "null-item": [None],
    "list-item": [[STEP]],
    "null-reps": [{"reps": None, "steps": [STEP]}],
    "zero-reps": [{"reps": 0, "steps": [STEP]}],
    "enormous-reps": [{"reps": 10**9, "steps": [STEP]}],
    "fractional-reps": [{"reps": 2.0, "steps": [STEP]}],
    "nested-reps": [{"reps": 2, "steps": [{"reps": 2, "steps": [STEP]}]}],
    "block-without-list": [{"reps": 2, "steps": "x"}],
    "pace-without-bound": step(target_pace={"slower_sec_per_km": 300}),
    "pace-extra-key": step(target_pace={"slower_sec_per_km": 300, "faster_sec_per_km": 290, "x": 1}),
    "pace-null-bound": step(target_pace={"slower_sec_per_km": None, "faster_sec_per_km": 290}),
    "pace-zero": step(target_pace={"slower_sec_per_km": 0, "faster_sec_per_km": 0}),
    "pace-fraction": step(target_pace={"slower_sec_per_km": 300.5, "faster_sec_per_km": 290}),
    "pace-empty": step(target_pace={}),
    "target-missing-bound": step(target_hr={"low": 120}),
    "target-null-bound": step(target_power={"low": None, "high": 200}),
    "note-not-text": step(note={"a": 1}),
    "exercise-not-text": step(exercise=3),
}
BROKEN_VARIANTS = {
    "variant-not-object": "breve",
    "variant-empty": {},
    "variant-without-title": {"steps": [STEP]},
    "variant-bad-description": {"title": "B", "description": 3, "steps": []},
    "variant-bad-steps": {"title": "B", "steps": [{"duration_value": 5}]},
}
READABLE = {
    "plain": [STEP],
    "none": [],
    "json-null": None,
    "full": [{"reps": 1, "steps": step(target_pace={"slower_sec_per_km": 300.0, "faster_sec_per_km": 290},
                                         note=None, extra="ignorato")},
             *step(type="rest", duration_value=0, target_hr={"low": 100, "high": 120.5}, target_pace=None)],
}


def insert(title, steps, *, offset=1, variant=None, active_short=False, sport="running", priority="flexible"):
    with db.connect() as conn:
        return str(conn.execute(
            """INSERT INTO plan_session(user_id,date,position,sport,title,description,steps,origin,plan_id,
                                        short_variant,is_short_active,priority)
               VALUES (%s,%s,1,%s,%s,'Nota',%s,'import','default',%s,%s,%s) RETURNING id""",
            [USER, TODAY + timedelta(days=offset), sport, title, Jsonb(steps),
             None if variant is None else Jsonb(variant), active_short, priority]).fetchone()[0])


def raw(sid=None):
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT id::text,title,steps,short_variant,is_short_active,priority FROM plan_session "
            "WHERE user_id=%s AND (%s::text IS NULL OR id::text=%s) ORDER BY id", [USER, sid, sid]).fetchall()
    return rows[0] if sid else rows


def drop_unwritable():
    """"full" is readable but not writable (one repetition, a zero-length rest): re-import
    and reactivation have always refused those, with their own message."""
    with db.connect() as conn:
        conn.execute("DELETE FROM plan_session WHERE user_id=%s AND title='full'", [USER])


@pytest.fixture
def client(monkeypatch):
    api_app._migrate_schema()
    monkeypatch.setattr(garmin_push, "garmin_readonly", lambda: False)
    monkeypatch.setattr(garmin_push, "WRITE_PAUSE_S", 0)

    def clean():
        with db.connect() as conn:
            for table in ("garmin_link", "garmin_move", "plan_session", "user_training_plan", "program_draft",
                          "plan_adaptation"):
                conn.execute(f"DELETE FROM {table} WHERE user_id = %s", [USER])

    clean()
    with db.connect() as conn:
        conn.execute("INSERT INTO user_training_plan(user_id,id,name,sports,is_active,imported_at) "
                     """VALUES (%s,'default','Piano','["running"]'::jsonb,TRUE,now()::text)""", [USER])
    overrides = api_app.app.dependency_overrides
    overrides[auth.current_user_id] = lambda: USER
    overrides[auth.current_user_email] = lambda: None
    yield TestClient(api_app.app)
    overrides.clear()
    clean()


@pytest.fixture
def corpus():
    """id -> (name, is it unreadable)."""
    ids = {}
    for name, steps in BROKEN_STEPS.items():
        if name == "enormous-reps":
            continue
        ids[insert(name, steps)] = (name, True)
    for name, variant in BROKEN_VARIANTS.items():
        ids[insert(name, [STEP], variant=variant, active_short=True)] = (name, True)
    for name, steps in READABLE.items():
        ids[insert(name, steps, offset=2)] = (name, False)
    return ids


READS = ("/plan", "/plan?plan_id=default", "/plan/list", "/plan/skeleton", "/plan/export", "/summary/week",
         "/progress", "/body/today", "/body/load", "/body/fitness-fatigue", "/nutrition/status",
         "/plan/adaptation", "/goals", "/plan/drafts", "/account/export")


def test_every_read_works_and_marks_only_the_unreadable(client, corpus):
    before = raw()
    for path in READS:
        response = client.get(path)
        assert response.status_code == 200, (path, response.text[:400])
    sessions = {s["id"]: s for s in client.get("/plan").json()["plan"]["sessions"]}
    assert set(sessions) == set(corpus)
    for sid, (name, broken) in corpus.items():
        session = sessions[sid]
        assert (session["title"], session["sport"], bool(session["date"])) == (name, "running", True)
        assert bool(session["warning"]) is broken, name
        if broken:
            assert (session["steps"], session["short_variant"], session["is_short_active"]) == ([], None, False)
    assert raw() == before


def test_exports_keep_the_originals_and_the_yaml_reads_back(client, corpus):
    drop_unwritable()
    exported = {row["id"]: row for row in client.get("/account/export").json()["data"]["plan_session"]}
    for sid, _, steps, variant, *_ in raw():
        assert (exported[sid]["steps"], exported[sid]["short_variant"]) == (steps, variant), corpus[sid][0]
    for name, path, mark in (("Piano", "/plan/export", "fasi non leggibili"),
                             ("Arricchito", "/plan/export?enriched=true", "Non riesco a leggere le fasi")):
        text = client.get(path).text
        assert mark in text
        response = client.post("/plan/parse", data={"yaml_text": text})
        assert response.status_code == 200, response.text[:400]
        draft = client.post("/plan/drafts", json={"source": "import", "mode": "new", "name": name,
                                                  "original_yaml": text})
        assert draft.status_code == 201, draft.text[:400]


def test_an_unreadable_session_can_be_edited_and_deleted(client):
    sid = insert("Rotta", BROKEN_STEPS["no-type"], variant=BROKEN_VARIANTS["variant-bad-steps"],
                 active_short=True, priority="alta")
    original = raw(sid)[2:5]

    renamed = client.patch(f"/plan/sessions/{sid}", json={"title": "Nuovo titolo"})
    assert renamed.status_code == 200 and renamed.json()["warning"]
    assert raw(sid)[2:5] == original
    # The editor sends the whole session back, empty steps included: the originals survive.
    whole = {k: v for k, v in renamed.json().items() if k not in ("id", "origin", "warning")}
    assert client.patch(f"/plan/sessions/{sid}", json=whole).status_code == 200
    assert raw(sid)[2:5] == original
    moved = client.patch(f"/plan/sessions/{sid}", json={"date": (TODAY + timedelta(days=3)).isoformat()})
    assert moved.status_code == 200 and raw(sid)[2:5] == original
    short = client.post(f"/plan/sessions/{sid}/toggle-short")
    assert short.status_code == 422 and raw(sid)[2:5] == original

    repaired = client.patch(f"/plan/sessions/{sid}", json={"steps": [STEP]})
    assert repaired.status_code == 200, repaired.text
    assert repaired.json()["warning"] is None
    assert repaired.json()["steps"][0]["duration_value"] == 20
    assert raw(sid)[3:5] == (None, False)

    other = insert("Da eliminare", BROKEN_STEPS["text-instead-of-list"])
    assert client.delete(f"/plan/sessions/{other}").status_code == 200
    assert [row[0] for row in raw()] == [sid]


def test_no_planner_replaces_or_rewrites_it(client):
    sid = insert("Rotta", BROKEN_STEPS["unknown-type"])
    before = raw(sid)
    stored = plan_store.list_sessions(USER)
    assert stored[0]["locked"] is True
    with pytest.raises(plan_store.SessionLocked):
        plan_store.update_session(USER, sid, {"title": "IA"}, by_user=False)
    day = (TODAY + timedelta(days=1)).isoformat()
    new = [{"date": day, "sport": "running", "title": "Nuova", "steps": []}]
    result = plan_store.replace_unlocked(USER, TODAY, TODAY + timedelta(days=5), new)
    assert [s["title"] for s in result.conflicts] == ["Nuova"] and raw(sid) == before
    plan_adaptation.run_check(USER, TODAY, days=[], checkins=[], readiness_state="rest",
                              threshold_now=None, mode="automatico", replan=lambda plan_id: None)
    assert raw(sid) == before


def test_switching_a_program_and_reviewing_a_draft_still_work(client, corpus):
    drop_unwritable()
    before = raw()
    draft = client.post("/plan/drafts", json={"source": "import", "mode": "merge", "target_plan_id": "default",
        "name": "Aggiunta", "original_yaml": f"sessions:\n  - date: {TODAY + timedelta(days=9)}\n"
                                        "    sport: running\n    title: Nuova\n"})
    assert draft.status_code in (200, 201), draft.text[:400]
    body = draft.json()
    checked = client.post(f"/plan/drafts/{body['id']}/validate", json={"expected_revision": body["revision"]})
    assert checked.status_code == 200, checked.text[:400]
    off = client.post("/plan/default/toggle-active", json={"is_active": False})
    assert off.status_code == 200, off.text[:400]
    review = client.post("/plan/default/activation-review").json()
    assert "token" in review, review
    on = client.post("/plan/default/toggle-active", json={"is_active": True, "validation_token": review["token"],
                                                          "acknowledge_insufficient_data": True})
    assert on.status_code == 200, on.text[:400]
    assert raw() == before


def test_garmin_sends_none_of_them_and_all_the_others(client, corpus):
    before = raw()
    sync = FakeSync()
    report = garmin_push.reconcile(USER, sync)
    broken = sum(flag for _, flag in corpus.values())
    assert (report.pushed, report.failed) == (len(corpus) - broken, broken)
    assert sorted(title for _, title in sync.client.calendar()) == sorted(READABLE)
    assert garmin_push.status(USER)["counts"]["failed"] == broken
    assert raw() == before


def test_the_log_names_no_person_and_no_content(client, caplog):
    insert("Titolo privato", step(type="parola-privata"))
    with caplog.at_level(logging.WARNING, logger="training_plan.stored_session"):
        plan_store.list_sessions(USER)
        plan_store.list_sessions(USER)
    messages = [r.getMessage() for r in caplog.records if r.name == "training_plan.stored_session"]
    assert len(messages) == 1
    assert not any(word in " ".join(messages) for word in (USER, "Titolo privato", "parola-privata", "Nota"))


def test_the_runbook_query_counts_exactly_these(client, corpus):
    query = re.search(r"<!-- sedute-illeggibili -->\s*```sql\n(.*?)```", RUNBOOK.read_text(), re.S).group(1)
    broken = [sid for sid, (_, flag) in corpus.items() if flag]

    def count():
        with db.connect() as conn, conn.transaction():
            conn.execute("SET TRANSACTION READ ONLY")
            return conn.execute(query).fetchone()[0]

    total = count()
    with db.connect() as conn:
        conn.execute("DELETE FROM plan_session WHERE user_id=%s AND id::text = ANY(%s)", [USER, broken])
    # Other tests may leave rows of other users: the difference is this corpus alone.
    assert total - count() == len(broken)
    remaining = count()
    with db.connect() as conn:
        conn.execute("DELETE FROM plan_session WHERE user_id=%s", [USER])
    assert count() == remaining  # none of the readable ones was counted
