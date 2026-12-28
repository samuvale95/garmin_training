"""Preview, AI draft and renewal read the same data (`training_plan/planning_basis.py`), and
what the athlete declares is saved, checked, editable, exported and deleted with them."""
from datetime import date, timedelta

import pytest

from training_plan import account, athlete, db, llm, programs, renewal

from .test_plan_renewal import (  # noqa: F401 - fixtures
    RACE, START, TODAY0, client, covered, history_before, renew, run, sessions_of, store, synced,
)
from .test_programs import local_store  # noqa: F401 - fixture

DECLARED = {
    "weekly_minutes": 150, "runs_per_week": 3, "experience": "1_3_anni", "injuries": [],
    "recent_time": {"distance_km": 10.0, "seconds": 3000, "date": "2026-12-01"},
}
AVAILABILITY = {"available_days": [1, 3, 5, 6], "weekday_minutes": 45, "weekend_minutes": 100, "long_run_day": 5}


def save_inputs(user="u", declared=DECLARED, availability=AVAILABILITY):
    athlete.save_data(user, {
        "injuries": declared["injuries"], "experience": declared["experience"],
        "runs_per_week": declared["runs_per_week"], "weekly_minutes": declared["weekly_minutes"],
        "recent_distance_km": declared["recent_time"]["distance_km"],
        "recent_seconds": declared["recent_time"]["seconds"],
        "recent_date": declared["recent_time"]["date"]})
    revision = programs.get_constraints(user)["revision"]
    programs.save_constraints(user, {"expected_revision": revision, "max_daily_minutes": None,
                                     "max_sessions_per_day": 1, **availability})


def ai_draft(user="u", distance=21.1, race=RACE):
    goal = programs.create_goal(user, {"type": "race", "name": "Gara", "race_date": race.isoformat(),
                                       "distance_km": distance, "sports": ["running"]})
    draft = programs.create_draft(user, {
        "name": "Programma", "source": "ai", "kind": "program", "mode": "new", "goal_id": goal["id"],
        "inputs": {"sports": ["running"], "user_prompt": "vai"}})
    job = programs.begin_generation(user, draft["id"], draft["revision"])
    programs.generate_draft(user, draft["id"], job["job_token"])
    draft = programs.get_draft(user, draft["id"])
    assert draft["status"] == "draft", draft["error"]
    return draft


def shape(sessions):
    """Days, lengths and paces: what the two must agree on."""
    def steps(items):
        return [("x", item["reps"], steps(item["steps"])) if "reps" in item else
                (item["type"], item["duration_type"], item["duration_value"],
                 tuple(sorted(item["target_pace"].items())) if item.get("target_pace") else None)
                for item in items]

    return [(s["date"] if isinstance(s["date"], str) else s["date"].isoformat(), s["sport"], steps(s["steps"]))
            for s in sorted(sessions, key=lambda s: str(s["date"]))]


def weeks_shape(weeks):
    return [(str(w["monday"]), w["phase"], w["target_minutes"], w["long_run_minutes"], w["running_days"],
             w["quality_sessions"]) for w in weeks]


def assert_preview_is_the_draft(user="u"):
    preview = renewal.preview(user, {"distance_km": 21.1, "race_date": RACE}, today=TODAY0)
    draft = ai_draft(user)
    assert weeks_shape(preview["weeks"]) == weeks_shape(draft["skeleton"]["weeks"])
    first = [s for s in draft["sessions"] if s["date"] < (START + timedelta(days=7)).isoformat()]
    assert shape(preview["first_week"]) == shape(first)
    return preview, draft


@pytest.mark.parametrize("injuries", [[], ["ginocchio"]])
def test_preview_and_rules_draft_agree_with_only_declared_data(store, injuries):
    save_inputs(declared={**DECLARED, "injuries": injuries})
    preview, draft = assert_preview_is_the_draft()
    assert preview["basis"] == "dichiarato" and preview["level"] == 2 and preview["paces_source"] == "tempo_recente"
    paced = [step for s in draft["sessions"] for step in s["steps"] if step.get("target_pace")]
    assert paced, "il tempo recente dà i ritmi anche alla bozza"
    for session in draft["sessions"]:
        day = date.fromisoformat(session["date"])
        if day == RACE:
            continue
        assert day.weekday() in AVAILABILITY["available_days"]
        assert programs._known_minutes(session) <= (100 if day.weekday() >= 5 else 45) + 1
    if injuries:
        assert all(w["quality_sessions"] == 0 for w in draft["skeleton"]["weeks"][:4])
        assert all(w["quality_sessions"] <= 1 for w in draft["skeleton"]["weeks"])
    # The long run is on the day asked.
    week = [s for s in draft["sessions"] if s["date"] < (START + timedelta(days=7)).isoformat()]
    longest = max(week, key=programs._known_minutes)
    assert date.fromisoformat(longest["date"]).weekday() == AVAILABILITY["long_run_day"]


def test_the_declared_draft_passes_its_own_check(store):
    """The rules that wrote it and the rules that review it read the same starting volume."""
    save_inputs()
    draft = ai_draft()
    checked = programs.validate_draft("u", draft["id"], draft["revision"])["validation"]
    assert [c["code"] for c in checked["confirmations"]] == []
    assert not checked["conflicts"]


def test_preview_and_rules_draft_agree_with_history_and_history_wins(store):
    history_before()
    save_inputs(declared={**DECLARED, "weekly_minutes": 600, "runs_per_week": 6})
    preview, draft = assert_preview_is_the_draft()
    assert preview["basis"] == "storico"
    # 140 minutes a week were run: the 600 declared do not count.
    assert draft["skeleton"]["weeks"][0]["target_minutes"] < 170


def test_the_model_stays_inside_the_same_limits(store, monkeypatch):
    save_inputs()
    preview = renewal.preview("u", {"distance_km": 21.1, "race_date": RACE}, today=TODAY0)
    seen = []

    def model(messages):
        from .test_plan_renewal import fake_model
        seen.append(messages[1]["content"])
        return fake_model(messages)

    monkeypatch.setattr(llm, "configured", lambda: True)
    monkeypatch.setattr(llm, "compose_plan", model)
    draft = ai_draft()
    assert seen and weeks_shape(preview["weeks"]) == weeks_shape(draft["skeleton"]["weeks"])


def test_renewal_keeps_the_declared_level_and_availability(store):
    save_inputs()
    draft = ai_draft()
    checked = programs.validate_draft("u", draft["id"], draft["revision"])
    plan_id = programs.activate_draft("u", draft["id"], checked["revision"], checked["validation"]["token"],
                                      True)["plan_id"]
    day = covered(plan_id) - timedelta(days=9)
    assert [o.kind for o in renew(store, day)] == ["applied"]
    skeleton = db.get_skeleton("u", plan_id=plan_id)
    assert skeleton["inputs"]["effective_level"] == 2
    for session in sessions_of(plan_id):
        day = date.fromisoformat(session["date"])
        if day != RACE:
            assert day.weekday() in AVAILABILITY["available_days"]
            assert programs._known_minutes(session) <= (100 if day.weekday() >= 5 else 45) + 1


def test_declared_data_are_validated_editable_exported_and_deleted(store, client):
    body = {"runs_per_week": 3, "injuries": [], "weekly_minutes": 150, "recent_distance_km": 10,
            "recent_seconds": 3000, "recent_date": "2026-12-01"}
    saved = client.put("/profile/athlete", json=body)
    assert saved.status_code == 200, saved.text
    assert saved.json()["athlete"]["weekly_minutes"] == 150
    athlete_data = client.get("/profile/athlete").json()["athlete"]
    assert {key: athlete_data[key] for key in body} == body
    # A screen that does not send the new fields does not wipe them.
    again = client.put("/profile/athlete", json={"runs_per_week": 4, "injuries": [],
                                                 "expected_updated_at": athlete_data["updated_at"]}).json()["athlete"]
    assert again["weekly_minutes"] == 150 and again["recent_seconds"] == 3000 and again["runs_per_week"] == 4
    for wrong in ({"weekly_minutes": 5000}, {"recent_distance_km": 10},
                  {"recent_distance_km": 10, "recent_seconds": 3000, "recent_date": "2099-01-01"},
                  {"recent_distance_km": 10, "recent_seconds": 60, "recent_date": "2026-12-01"}):
        assert client.put("/profile/athlete", json=wrong).status_code == 422, wrong

    revision = client.get("/plan/constraints").json()["revision"]
    out = client.put("/plan/constraints", json={"expected_revision": revision, **AVAILABILITY})
    assert out.status_code == 200, out.text
    assert out.json()["long_run_day"] == 5 and out.json()["weekday_minutes"] == 45
    limits = client.get("/plan/constraints").json()
    assert {key: limits[key] for key in AVAILABILITY} == AVAILABILITY
    kept = client.put("/plan/constraints", json={"expected_revision": out.json()["revision"],
                                                 "available_days": [1, 5]}).json()
    assert kept["weekend_minutes"] == 100 and kept["long_run_day"] == 5
    for wrong in ({"weekday_minutes": 0}, {"weekend_minutes": 2000}, {"long_run_day": 7}):
        response = client.put("/plan/constraints", json={"expected_revision": kept["revision"], **wrong})
        assert response.status_code == 422, wrong
    cleared = client.put("/plan/constraints", json={"expected_revision": kept["revision"],
                                                    "weekday_minutes": None}).json()
    assert cleared["weekday_minutes"] is None

    data = account.export_snapshot("u", None)["data"]
    assert data["athlete_data"][0]["weekly_minutes"] == 150
    assert data["athlete_data"][0]["recent_date"] == "2026-12-01"
    assert data["planning_constraints"][0]["data"]["long_run_day"] == 5

    clear = {key: None for key in ("weekly_minutes", "recent_distance_km", "recent_seconds", "recent_date")}
    assert client.put("/profile/athlete", json=clear).status_code == 409  # no version: nothing is erased
    version = client.get("/profile/athlete").json()["athlete"]["updated_at"]
    assert client.put("/profile/athlete", json={**clear, "expected_updated_at": version}).status_code == 200
    athlete_data = client.get("/profile/athlete").json()["athlete"]
    assert {key: athlete_data[key] for key in clear} == clear

    account.delete_rows("u", email=None, was_admin=False)
    with store.connect() as conn:
        for table in ("athlete_data", "planning_constraints"):
            assert conn.execute(f"SELECT count(*) FROM {table} WHERE user_id='u'").fetchone()[0] == 0


def test_the_preview_reads_what_is_saved_and_lets_it_be_tried_differently(store):
    save_inputs()
    saved = renewal.preview("u", {}, today=TODAY0)
    tried = renewal.preview("u", {"weekly_minutes": 90, "available_days": [2]}, today=TODAY0)
    assert saved["weeks"][0]["target_minutes"] > tried["weeks"][0]["target_minutes"]
    assert {date.fromisoformat(str(s["date"])).weekday() for s in tried["first_week"]} == {2}
    assert athlete.get_data("u")["weekly_minutes"] == 150
    assert programs.get_constraints("u")["available_days"] == [1, 3, 5, 6]
