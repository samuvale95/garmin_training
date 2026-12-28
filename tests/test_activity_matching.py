"""Which recorded activity ticks off which session: the table shared with the web app."""

import json
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from training_plan import db, history, plan_store, programs

from .test_garmin_moves import local_links, writable  # noqa: F401

TABLE = json.loads((Path(__file__).parent / "fixtures" / "activity_matching.json").read_text())
CASES = TABLE["cases"]


@pytest.mark.parametrize(("sport", "family"), TABLE["families"].items())
def test_every_name_of_a_sport_has_one_family(sport, family):
    assert history.sport_family(sport) == family
    assert programs._plan_family(sport) == family


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_each_activity_belongs_to_at_most_one_session(local_links, case):  # noqa: F811
    today = programs._today()
    db.ensure_plan("u", plan_id="on", name="on")
    db.ensure_plan("u", plan_id="off", name="off")
    db.set_plan_active("u", "off", False)
    ids = {}
    for session in case["sessions"]:
        created = plan_store.create_session(
            "u", {"date": (today + timedelta(days=session["day"])).isoformat(), "sport": session.get("sport", "running"),
                  "title": session["id"], "steps": []},
            origin="import", plan_id="off" if session.get("off") else "on")
        ids[session["id"]] = created["id"]
        if "workout" in session:
            with local_links() as conn:
                conn.execute("INSERT INTO garmin_link(user_id,session_id,workout_id,managed_token) VALUES('u',%s,%s,%s)",
                             [created["id"], session["workout"], "token" if session.get("passo") else None])
    gone = str(uuid4())
    for activity in case["activities"]:
        summary = {}
        if "workout" in activity:
            summary["workoutId"] = activity["workout"]
        if "named" in activity:
            summary["plan_session_id"] = ids.get(activity["named"], gone)
        history.save_activity("u", activity.get("source", "garmin"), activity["id"], today + timedelta(days=activity["day"]),
                              {"sport": activity.get("sport", "running")})
        with local_links() as conn:
            conn.execute("UPDATE activity SET summary=%s, duplicate_of=NULL WHERE user_id='u' AND activity_id=%s",
                         [Jsonb(summary), activity["id"]])

    names = {value: key for key, value in ids.items()}
    start, end = today, today + timedelta(days=3)
    screens = programs.activity_sessions("u", start, end)
    assert {str(key[1]): names[sid] for key, sid in screens.items()} == case["claimed"]
    with db.connect() as conn, conn.cursor(row_factory=dict_row) as cur:
        done, claimed = programs._session_activities(cur, "u")
        assert programs._completed_ids(cur, "u") == set(done)
    assert claimed == screens  # one answer, whatever the range
    assert {names[sid]: key[1] for sid, key in done.items()} == case["done"]
