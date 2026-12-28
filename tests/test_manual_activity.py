"""Workouts entered by hand: read in full and edited, against a real local PostgreSQL."""
from __future__ import annotations

import json
from datetime import date, timedelta
from importlib import import_module

import pytest
from fastapi.testclient import TestClient

from training_plan import account, db, garmin_push, history, programs
from training_plan.api import routes_energy

from .test_account_profile_db import pg  # noqa: F401 - fixture
from .test_programs import session

app_module = import_module("training_plan.api.app")

TODAY = date.today()
YESTERDAY = TODAY - timedelta(days=1)


@pytest.fixture
def api(pg, monkeypatch):
    garmin_push.ensure_schema()
    account.ensure_schema()  # guards the tables created after the fixture's first pass
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    monkeypatch.setattr(routes_energy, "_weight", lambda user_id: 70.0)
    monkeypatch.setattr(routes_energy, "garmin_day", lambda user_id, day: None)
    return TestClient(app_module.app)


def body(**changes):
    return {"day": TODAY.isoformat(), "sport": "soccer", "title": "Calcetto", "duration_min": 60,
            "distance_km": None, "rpe": 7, "notes": "gambe pesanti\nsabbia", **changes}


def create(api, **changes):
    response = api.post("/activities/manual", json=body(**changes))
    assert response.status_code == 200, response.text
    return response.json()["activity"]


def listed(api, start=YESTERDAY, end=TODAY):
    response = api.get("/activities", params={"start": start.isoformat(), "end": end.isoformat()})
    assert response.status_code == 200, response.text
    return response.json()["activities"]


def stored(pg, activity_id):
    with pg() as conn:
        return conn.execute(
            "SELECT user_id, source, day, sport, title, distance_km, duration_min, calories, summary, fetched_at "
            "FROM activity WHERE activity_id = %s", [activity_id]).fetchall()


def test_effort_and_notes_are_read_back_only_for_hand_entered_workouts(api):
    created = create(api)
    assert (created["rpe"], created["notes"], created["source"]) == (7, "gambe pesanti\nsabbia", "manual")
    history.save_activity("u", "garmin", 11, TODAY, {"sport": "running", "duration_min": 30,
                                                     "summary": {"rpe": 3, "notes": "dal fornitore"}})
    rows = listed(api)
    by_source = {row["source"]: row for row in rows}
    assert len(rows) == 2, rows
    assert (by_source["manual"]["rpe"], by_source["manual"]["notes"]) == (7, "gambe pesanti\nsabbia")
    assert (by_source["stima"]["rpe"], by_source["stima"]["notes"]) == (None, None)


def test_an_edit_rewrites_the_row_and_what_is_derived_from_it(api, pg):
    created = create(api)
    with pg() as conn:
        conn.execute("""UPDATE activity SET summary = summary || '{"kept": 1}' WHERE activity_id = %s""",
                     [created["activity_id"]])
    before = history.activities_version("u")

    response = api.put(f"/activities/manual/{created['activity_id']}", json=body(
        day=YESTERDAY.isoformat(), sport="cycling", title="  ", duration_min=90, distance_km=31.5, rpe=3, notes=None))

    assert response.status_code == 200, response.text
    out = response.json()["activity"]
    assert (out["day"], out["sport"], out["family"], out["minutes"], out["distance_km"], out["rpe"], out["notes"]) == (
        YESTERDAY.isoformat(), "cycling", "ride", 90, 31.5, 3, None)
    assert out["title"] and out["title"] != "Calcetto" and out["kcal"] != created["kcal"]
    [row] = stored(pg, created["activity_id"])
    assert row[1:7] == ("manual", YESTERDAY, "cycling", out["title"], 31.5, 90)
    assert row[7] == out["kcal"] and row[8] == {"rpe": 3, "notes": None, "manual": True, "kept": 1}
    # Count unchanged, so only the timestamp can tell the level, records and stats to recompute.
    after = history.activities_version("u")
    assert after[0] == before[0] and after[1] > before[1]
    assert listed(api, TODAY, TODAY) == []
    [again] = listed(api)
    assert again == {**out, "start_time": again["start_time"]}


def test_the_session_it_ticks_off_follows_the_edit(api):
    saved = programs.create_session("u", {**session(), "date": TODAY.isoformat(), "acknowledge_insufficient_data": True})
    created = create(api)
    url = f"/activities/manual/{created['activity_id']}"
    ticked = lambda: [a["plan_session_id"] for a in listed(api)]
    assert ticked() == [None]
    assert api.put(url, json=body(sport="running")).status_code == 200
    assert ticked() == [saved["id"]]
    assert api.put(url, json=body(sport="running", day=YESTERDAY.isoformat())).status_code == 200
    assert ticked() == [None]
    assert api.put(url, json=body(sport="running")).status_code == 200
    assert ticked() == [saved["id"]]
    assert api.delete(url).status_code == 200 and listed(api) == []


def test_only_the_owner_edits_and_only_what_was_entered_by_hand(api, pg, monkeypatch):
    created = create(api)
    url = f"/activities/manual/{created['activity_id']}"
    before = stored(pg, created["activity_id"])
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "altro")
    response = api.put(url, json=body(title="rubata"))
    assert response.status_code == 404 and "non trovata" in response.json()["message"], response.text
    assert stored(pg, created["activity_id"]) == before and listed(api) == []

    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    assert api.put("/activities/manual/999999", json=body()).status_code == 404
    for activity_id, source in ((21, "garmin"), (22, "strava")):
        history.save_activity("u", source, activity_id, TODAY, {"sport": "running", "title": "Importata"})
        imported = stored(pg, activity_id)
        response = api.put(f"/activities/manual/{activity_id}", json=body())
        assert response.status_code == 409 and "Garmin o Strava" in response.json()["message"], response.text
        assert stored(pg, activity_id) == imported
        assert api.delete(f"/activities/manual/{activity_id}").status_code == 404
    with pg() as conn:
        assert conn.execute("SELECT count(*) FROM activity").fetchone()[0] == 3


@pytest.mark.parametrize("wrong", [{"duration_min": 0}, {"rpe": 0}, {"rpe": 11}, {"day": "ieri"}, {"title": None}])
def test_an_edit_is_validated_like_a_creation(api, pg, wrong):
    created = create(api)
    before = stored(pg, created["activity_id"])
    assert api.post("/activities/manual", json=body(**wrong)).status_code == 422
    assert api.put(f"/activities/manual/{created['activity_id']}", json=body(**wrong)).status_code == 422
    assert stored(pg, created["activity_id"]) == before


def test_an_edit_respects_the_account_guard(api, pg):
    created = create(api)
    before = stored(pg, created["activity_id"])
    with pg() as conn:
        # A request that got past the sign-in check while the account was being removed.
        conn.execute("UPDATE account_write_guard SET deleted = TRUE WHERE account_id = 'u'")
    response = api.put(f"/activities/manual/{created['activity_id']}", json=body(title="tardi"))
    assert response.status_code == 410, response.text
    assert stored(pg, created["activity_id"]) == before


def test_the_day_energy_counts_a_hand_entered_workout(api):
    created = create(api)
    response = api.get("/energy/day", params={"day": TODAY.isoformat()})
    assert response.status_code == 200, response.text
    [activity] = response.json()["activities"]
    assert (activity["source"], activity["kcal"]) == ("manual", created["kcal"])


BAD_NUMBERS = [(field, value) for field in ("duration_min", "distance_km")
               for value in ("-1", "-Infinity", "Infinity", "NaN", "1e999", "1e12")] + [
    ("duration_min", "0"), ("rpe", "-1"), ("rpe", "NaN"), ("rpe", "Infinity")]


@pytest.mark.parametrize(("field", "value"), BAD_NUMBERS)
def test_negative_and_non_finite_numbers_are_refused_in_italian(api, pg, field, value):
    created = create(api)
    before = stored(pg, created["activity_id"])
    # Written by hand: these are not numbers a JSON library will send.
    raw = json.dumps(body(**{field: "__value__"})).replace('"__value__"', value)
    client = TestClient(app_module.app, raise_server_exceptions=False)
    headers = {"Content-Type": "application/json"}
    for response in (client.post("/activities/manual", content=raw, headers=headers),
                     client.put(f"/activities/manual/{created['activity_id']}", content=raw, headers=headers)):
        assert response.status_code == 422, response.text
        assert response.json()["category"] == "validation_failed"
        assert {"duration_min": "durata", "distance_km": "distanza", "rpe": "sforzo"}[field] in response.json()["message"].lower()
    assert stored(pg, created["activity_id"]) == before
    assert len(listed(api)) == 1


def test_a_distance_of_zero_is_a_number(api):
    assert create(api, distance_km=0)["distance_km"] == 0


def test_deleting_again_says_it_is_already_gone(api):
    created = create(api)
    url = f"/activities/manual/{created['activity_id']}"
    assert api.delete(url).status_code == 200
    response = api.delete(url)
    assert response.status_code == 404, response.text
    assert response.json()["category"] == "validation_failed"
    assert response.json()["message"] == "Attività manuale non trovata: è già stata eliminata."


def test_deleting_an_imported_activity_says_where_to_do_it(api):
    history.save_activity("u", "garmin", 31, TODAY, {"sport": "running", "title": "Importata"})
    response = api.delete("/activities/manual/31")
    assert response.status_code == 404 and "Garmin o Strava" in response.json()["message"], response.text
    assert len(listed(api)) == 1
