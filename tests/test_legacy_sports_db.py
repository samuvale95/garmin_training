"""Rows an earlier release could write (`sport` was free text there): read as the right sport,
never rewritten, and one unreadable session does not hold back the others."""

from datetime import date, timedelta

import pytest

from training_plan import db, garmin_push, plan_export, plan_store, programs
from training_plan.garmin_sync import GarminSync

from .test_garmin_push import FakeSync

USER = "legacy-sports"
TODAY = date.today()


@pytest.fixture
def rows(monkeypatch):
    for module in (programs, plan_store, garmin_push):
        module.ensure_schema()
    monkeypatch.setattr(garmin_push, "garmin_readonly", lambda: False)
    monkeypatch.setattr(garmin_push, "WRITE_PAUSE_S", 0)

    def clean():
        with db.connect() as conn:
            for table in ("garmin_link", "garmin_move", "plan_session", "user_training_plan"):
                conn.execute(f"DELETE FROM {table} WHERE user_id = %s", [USER])

    clean()
    with db.connect() as conn:
        conn.execute("INSERT INTO user_training_plan(user_id,id,name,sports,is_active,imported_at) "
                     """VALUES (%s,'default','Piano','["run","strength"]'::jsonb,TRUE,now()::text)""", [USER])

    def add(sport, title, *, steps=None, offset=1, **extra):
        return plan_store.create_session(USER, {
            "date": (TODAY + timedelta(days=offset)).isoformat(), "sport": sport, "title": title,
            "steps": steps or [], **extra}, origin="import")["id"]

    yield add
    clean()


def stored_sports():
    with db.connect() as conn:
        return sorted(r[0] for r in conn.execute("SELECT sport FROM plan_session WHERE user_id=%s", [USER]))


def test_readers_see_known_sports_and_the_rows_stay_as_they_are(rows):
    rows("strength", "Forza")
    rows("bike", "Bici")
    rows("yoga", "Yoga")
    assert {s["sport"] for s in plan_store.list_sessions(USER)} == {"strength_training", "cycling", "other"}
    assert db.list_plans(USER)[0].sports == ["running", "strength_training"]
    assert "strength_training" in plan_export.serialize_enriched_plan_yaml(plan_export.build_enriched_plan_dict(USER))
    assert stored_sports() == ["bike", "strength", "yoga"]


def test_a_legacy_row_can_still_be_edited(rows):
    sid = rows("strength", "Forza")
    assert programs.update_session(USER, sid, {"title": "Forza A"}, notify=False)["sport"] == "strength_training"
    assert stored_sports() == ["strength"]


def test_a_replan_swaps_legacy_running_rows(rows):
    rows("run", "Vecchia")
    rows("run", "Bloccata", offset=2)
    with db.connect() as conn:
        conn.execute("UPDATE plan_session SET locked=TRUE WHERE user_id=%s AND title='Bloccata'", [USER])
    new = [{"date": (TODAY + timedelta(days=d)).isoformat(), "sport": "running", "title": "Nuova", "steps": []}
           for d in (1, 2)]
    result = plan_store.replace_unlocked(USER, TODAY, TODAY + timedelta(days=3), new, sports=("running",))
    assert [s["title"] for s in result.conflicts] == ["Nuova"]
    assert sorted(s["title"] for s in plan_store.list_sessions(USER)) == ["Bloccata", "Nuova"]


BROKEN = [{"type": "sconosciuto", "duration_type": "time", "duration_value": 5}]
UNREADABLE = [{"duration_value": 5}]


@pytest.mark.parametrize("steps", [BROKEN, UNREADABLE], ids=["payload", "model"])
def test_one_broken_session_is_marked_and_the_others_are_sent(rows, steps):
    sync = FakeSync()
    broken = rows("running", "Rotta", steps=steps)
    fine = rows("strength", "Forza", offset=2)
    report = garmin_push.reconcile(USER, sync)
    assert (report.pushed, report.failed) == (1, 1)
    assert [title for _, title in sync.client.calendar()] == ["Forza"]

    status = {s["session_id"]: s for s in garmin_push.status(USER)["sessions"]}
    assert status[fine]["status"] == "ok"
    assert status[broken]["status"] == "failed" and "Rotta" in status[broken]["error"]
    assert [s.title for s in garmin_push.preview(USER, sync).to_create] == []
    assert garmin_push.align(USER, sync, {broken}) == {broken}


def test_a_session_that_breaks_after_being_sent_stays_on_garmin(rows):
    sync = FakeSync()
    sid = rows("running", "Corsa")
    garmin_push.reconcile(USER, sync)
    with db.connect() as conn:
        conn.execute("""UPDATE plan_session SET steps='[{"duration_value": 5}]'::jsonb WHERE id=%s""", [sid])
    report = garmin_push.reconcile(USER, sync)
    assert (report.deleted, report.failed) == (0, 1)
    assert [title for _, title in sync.client.calendar()] == ["Corsa"]
    assert garmin_push.preview(USER, sync).to_remove == []
    # Repaired: it goes up again, once.
    with db.connect() as conn:
        conn.execute("UPDATE plan_session SET steps='[]'::jsonb WHERE id=%s", [sid])
    garmin_push.reconcile(USER, sync)
    assert [title for _, title in sync.client.calendar()] == ["Corsa"]
    assert garmin_push.status(USER)["counts"] == {"ok": 1, "pending": 0, "failed": 0}
