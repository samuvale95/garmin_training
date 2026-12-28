"""What is already saved stays usable, whatever today's limits say; what is new is checked.

Rows written by earlier releases can be readable and still outside the write limits (a
block done once, a phase lasting zero). They reactivate and survive the YAML round trip
untouched. PostgreSQL only through `PASSO_TEST_DATABASE_URL` (the `local_store` fixture).
"""
from __future__ import annotations

from datetime import date, timedelta
from importlib import import_module

import pytest
import yaml
from fastapi.testclient import TestClient

from training_plan import cli, db, plan_store, programs
from training_plan.parser import TrainingPlanValidationError, parse_plan_text

from .test_programs import local_store, seed, session  # noqa: F401 - fixture

app_module = import_module("training_plan.api.app")


def step(value=10, **kw):
    return {"type": "interval", "duration_type": "time", "duration_value": value, **kw}


def legacy():
    """One saved session for each value the write limits now refuse."""
    once = {**session(day=2, title="Blocco unico"), "steps": [{"reps": 1, "steps": [step()]}]}
    zero = {**session(day=3, title="Fase zero"), "steps": [step(0), step()], "min_duration_minutes": 0,
            "short_variant": {"title": "Breve", "steps": [{"reps": 1, "steps": [step(0)]}]}}
    other = {**session(day=4, title="Altri limiti"), "steps": [
        step(2000, target_pace={"slower_sec_per_km": 300, "faster_sec_per_km": 300}),
        step(exercise="ESERCIZIO_DI_UNA_VOLTA", target_hr={"low": 0, "high": 150}),
    ]}
    return [once, zero, other]


@pytest.fixture
def api(local_store, monkeypatch):  # noqa: F811
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    return TestClient(app_module.app)


def phases(rows):
    """Date, title and phases, without what the file format leaves out when empty."""
    def clean(value):
        if isinstance(value, dict):
            return {k: clean(v) for k, v in value.items() if v not in (None, "")}
        return [clean(v) for v in value] if isinstance(value, list) else value
    return [clean({k: row[k] for k in ("date", "title", "steps", "min_duration_minutes", "short_variant")})
            for row in rows]


def test_a_program_with_saved_out_of_limit_sessions_reactivates_untouched(api):
    seed(sessions=legacy())
    before = plan_store.list_sessions("u")
    db.set_plan_active("u", "running", False)
    check = api.post("/plan/running/activation-review")
    assert check.status_code == 200, check.text
    programs.toggle_program("u", "running", True, check.json()["token"], True)
    assert db.get_plan("u", plan_id="running").is_active
    assert plan_store.list_sessions("u") == before


def test_the_export_of_saved_sessions_imports_back_without_changes(api):
    seed(sessions=legacy())
    before = plan_store.list_sessions("u")
    exported = api.get("/plan/export", params={"plan_id": "running"}).text
    preview = api.post("/plan/parse", data={"yaml_text": exported})
    assert preview.status_code == 200, preview.text
    draft = programs.create_draft("u", {"name": "Ritorno", "source": "import", "mode": "replace",
                                        "target_plan_id": "running", "original_yaml": exported})
    assert draft["status"] == "draft", draft["error"]
    checked = programs.validate_draft("u", draft["id"], draft["revision"])
    assert checked["validation"]["status"] != "conflict", checked["validation"]["conflicts"]
    programs.activate_draft("u", draft["id"], checked["revision"], checked["validation"]["token"], True)
    assert phases(plan_store.list_sessions("u")) == phases(before)


def test_a_draft_of_saved_sessions_can_still_be_edited(api):
    seed(sessions=legacy())
    exported = api.get("/plan/export", params={"plan_id": "running"}).text
    draft = programs.create_draft("u", {"name": "Ritorno", "source": "import", "original_yaml": exported})
    renamed = programs.patch_draft("u", draft["id"], draft["revision"], {"name": "Altro nome"})
    assert renamed["status"] == "draft"


# ---- structure is never excused -----------------------------------------------------------


def test_a_saved_session_does_not_excuse_a_missing_short_version(api):
    seed(sessions=legacy()[:1])
    with pytest.raises(programs.PlanningError):
        programs.create_draft("u", {"name": "A", "source": "import",
                                    "sessions": [{**legacy()[0], "is_short_active": True}]})


def test_a_saved_session_does_not_excuse_a_new_short_version_title(api):
    seed(sessions=legacy()[1:2])
    exported = yaml.safe_load(api.get("/plan/export", params={"plan_id": "running"}).text)
    exported["sessions"][0]["short_variant"]["title"] = "x" * 201
    text = yaml.safe_dump(exported)
    refused = programs.create_draft("u", {"name": "A", "source": "import", "original_yaml": text})
    assert refused["status"] == "failed", refused["sessions"]
    assert api.post("/plan/parse", data={"yaml_text": text}).status_code == 422


# ---- reading limits are not writing limits ------------------------------------------------


def beyond():
    """Saved by releases that had no upper limits."""
    return [
        {**session(day=2, title="Cento"), "steps": [{"reps": 100, "steps": [step()]}]},
        {**session(day=3, title="Seicento", sport="strength_training"),
         "steps": [{"type": "interval", "duration_type": "reps", "duration_value": 600}]},
        {**session(day=4, title="Lunghissima"), "steps": [step(5000)]},
    ]


def test_an_export_beyond_the_write_limits_imports_back(api):
    seed(sessions=beyond())
    before = plan_store.list_sessions("u")
    assert [row["warning"] for row in before] == [None] * 3
    exported = api.get("/plan/export", params={"plan_id": "running"}).text
    assert api.post("/plan/parse", data={"yaml_text": exported}).status_code == 200
    draft = programs.create_draft("u", {"name": "Ritorno", "source": "import", "mode": "replace",
                                        "target_plan_id": "running", "original_yaml": exported})
    assert draft["status"] == "draft", draft["error"]
    assert phases(draft["sessions"]) == phases(before)


@pytest.mark.parametrize("reps", [100, 10**6])
def test_the_reading_ceiling_is_only_for_what_is_saved(api, reps):
    seed(sessions=beyond()[:1])
    text = file_of(saved_entry(title="Cento", steps=[{"repeat": reps, "steps": [step()]}],
                               date=session(day=2 if reps > 100 else 3)["date"]))
    assert api.post("/plan/parse", data={"yaml_text": text}).status_code == 422


# ---- moving, shortening and editing a saved session ---------------------------------------


def values(row):
    return {k: row[k] for k in ("title", "steps", "min_duration_minutes")}


@pytest.mark.parametrize("index", range(6), ids=["once", "zero", "other", "hundred", "six-hundred", "very-long"])
def test_a_saved_out_of_limit_session_moves_and_shortens_untouched(api, index):
    [row] = seed(sessions=(legacy() + beyond())[index:index + 1])
    url = f"/plan/sessions/{row['id']}"
    moved = api.patch(url, json={"date": (date.today() + timedelta(days=12)).isoformat()})
    assert moved.status_code == 200, moved.text
    [stored] = plan_store.list_sessions("u")
    assert values(stored) == values(row) and stored["short_variant"] == row["short_variant"]
    for active in (True, False):
        toggled = api.post(f"{url}/toggle-short")
        assert toggled.status_code == 200, toggled.text
        [stored] = plan_store.list_sessions("u")
        assert stored["is_short_active"] is active and values(stored) == values(row)


def test_editing_a_saved_session_validates_what_changed(api):
    [row] = seed(sessions=legacy()[1:2])
    url = f"/plan/sessions/{row['id']}"
    assert api.patch(url, json={"title": "Altro titolo"}).status_code == 200
    # The whole form sent back with one more phase: the old zero stays, the new one is read.
    longer = [*row["steps"], step(15)]
    assert api.patch(url, json={"steps": longer, "short_variant": row["short_variant"]}).status_code == 200
    for wrong in ({"steps": [*longer, step(0)]}, {"steps": [step(2000)]}, {"title": "x" * 201},
                  {"min_duration_minutes": -1},
                  {"short_variant": {**row["short_variant"], "title": "x" * 201}},
                  {"short_variant": None, "is_short_active": True}):
        refused = api.patch(url, json=wrong)
        assert refused.status_code == 422, (wrong, refused.text)
    [stored] = plan_store.list_sessions("u")
    assert [s["duration_value"] for s in stored["steps"]] == [0, 10, 15]
    assert not (stored["is_short_active"] and stored["short_variant"] is None)


def file_of(*sessions):
    return yaml.safe_dump({"sessions": list(sessions)}, sort_keys=False)


def saved_entry(**changes):
    entry = {"date": session(day=2)["date"], "sport": "running", "title": "Blocco unico",
             "steps": [{"repeat": 1, "steps": [step()]}]}
    return {**entry, **changes}


NEW = {
    "another day": {"date": (date.today() + timedelta(days=9)).isoformat()},
    "another title": {"title": "Copia"},
    "other phases": {"steps": [{"repeat": 1, "steps": [step(20)]}]},
    "one more zero phase": {"steps": [{"repeat": 1, "steps": [step()]}, step(0)]},
}


@pytest.mark.parametrize("changes", NEW.values(), ids=NEW)
def test_what_differs_from_the_saved_session_is_validated_as_new(api, changes):
    seed(sessions=legacy()[:1])
    accepted = programs.create_draft("u", {"name": "A", "source": "import", "original_yaml": file_of(saved_entry())})
    assert accepted["status"] == "draft", accepted["error"]
    text = file_of(saved_entry(**changes))
    refused = programs.create_draft("u", {"name": "B", "source": "import", "original_yaml": text})
    assert refused["status"] == "failed" and refused["sessions"] == []
    assert api.post("/plan/parse", data={"yaml_text": text}).status_code == 422


def test_new_input_is_validated_as_before(api):
    seed(user="someone-else", sessions=legacy()[:1])  # another account's rows count for nothing
    refused = programs.create_draft("u", {"name": "B", "source": "import", "original_yaml": file_of(saved_entry())})
    assert refused["status"] == "failed"
    assert "'repeat' must be a whole number between 2 and 99" in refused["error"]["details"][0]
    for new in legacy():
        with pytest.raises(programs.PlanningError):
            programs.create_session("u", new)
        with pytest.raises(programs.PlanningError):
            programs.create_draft("u", {"name": "C", "source": "import", "sessions": [new]})
    with pytest.raises(TrainingPlanValidationError):
        parse_plan_text(file_of(saved_entry()))


# ---- a saved value stays where it was, as many times as it was --------------------------------


def zero_in_block(reps=6, **changes):
    return {**session(day=2, title="Zero nel blocco"), "steps": [{"reps": reps, "steps": [step(), step(0)]}], **changes}


REUSED = {
    "a new block of 99": (legacy()[1], lambda row: {"steps": [step(), {"reps": 99, "steps": [step(0)]}]}),
    "a block of the same size": (legacy()[1], lambda row: {"steps": [step(), {"reps": 2, "steps": [step(0)]}]}),
    "a bigger block": (zero_in_block(), lambda row: {"steps": zero_in_block(60)["steps"]}),
    "a smaller block": (zero_in_block(), lambda row: {"steps": zero_in_block(3)["steps"]}),
    "the block twice": (zero_in_block(), lambda row: {"steps": zero_in_block()["steps"] * 2}),
    "out of its block": (zero_in_block(), lambda row: {"steps": [step(), step(0)]}),
}


@pytest.mark.parametrize("saved,change", REUSED.values(), ids=REUSED)
def test_a_saved_value_is_not_reused_in_a_new_or_bigger_block(api, saved, change):
    [row] = seed(sessions=[saved])
    refused = api.patch(f"/plan/sessions/{row['id']}", json=change(row))
    assert refused.status_code == 422, refused.text
    assert plan_store.list_sessions("u") == [row]


@pytest.mark.parametrize("other_duration", [20, 10], ids=["different phases", "same phases"])
def test_a_zero_phase_cannot_move_to_another_block_with_the_same_repetitions(api, other_duration):
    saved = zero_in_block()
    saved["steps"].append({"reps": 6, "steps": [step(other_duration)]})
    [row] = seed(sessions=[saved])
    moved = [{"reps": 6, "steps": [step()]},
             {"reps": 6, "steps": [step(other_duration), step(0)]}]
    refused = api.patch(f"/plan/sessions/{row['id']}", json={"steps": moved})
    assert refused.status_code == 422, refused.text
    assert "durata, distanza o ripetizioni fuori dai limiti" in refused.text
    assert plan_store.list_sessions("u") == [row]


def test_a_saved_block_keeps_its_value_while_the_rest_changes(api):
    saved = zero_in_block()
    saved["steps"].append({"reps": 6, "steps": [step()]})
    [row] = seed(sessions=[saved])
    longer = [step(15), {"reps": 6, "steps": [step(20)]}, *row["steps"]]
    edited = api.patch(f"/plan/sessions/{row['id']}", json={"title": "Titolo nuovo", "steps": longer})
    assert edited.status_code == 200, edited.text
    [stored] = plan_store.list_sessions("u")
    assert stored["title"] == "Titolo nuovo"
    assert [(block["reps"], [phase["duration_value"] for phase in block["steps"]])
            for block in stored["steps"][-2:]] == [(6, [10, 0]), (6, [10])]


def test_the_short_version_made_from_a_saved_block_does_not_move_its_value(api):
    [row] = seed(sessions=[zero_in_block()])
    toggled = api.post(f"/plan/sessions/{row['id']}/toggle-short")
    assert toggled.status_code == 200, toggled.text
    [stored] = plan_store.list_sessions("u")
    assert stored["steps"] == row["steps"] and stored["is_short_active"]
    assert [block["reps"] for block in stored["short_variant"]["steps"]] == [6]


@pytest.mark.parametrize("own", [True, False], ids=["the owner", "someone else"])
def test_the_cli_sends_an_export_and_the_server_decides_on_the_saved_limits(api, monkeypatch, tmp_path, capsys, own):
    seed(sessions=beyond()[:1])
    path = tmp_path / "ritorno.yaml"
    path.write_text(api.get("/plan/export", params={"plan_id": "running"}).text)
    if not own:
        monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "someone-else")
    monkeypatch.setenv("PASSO_API_URL", "http://passo.test")
    monkeypatch.setenv("PASSO_ACCESS_TOKEN", "test-token")
    monkeypatch.setattr(cli, "load_dotenv", lambda: None)
    monkeypatch.setattr(cli.requests, "post", lambda url, json, **kw: api.post(url.removeprefix("http://passo.test"), json=json))
    assert cli.main(["sync", "--file", str(path)]) == (0 if own else 1)
    if not own:
        assert "'repeat' must be a whole number between 2 and 99" in capsys.readouterr().err
