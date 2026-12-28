"""Upgrade of a pre-refactor database: two boots, nothing lost, nothing rewritten.

`fixtures/schema_a58dfed.sql` is the schema the last file-first release left behind.
The test fills it with data of that time, runs the API's whole startup bootstrap twice and
compares every pre-existing table row by row.

Needs PASSO_TEST_DATABASE_URL on a local PostgreSQL; creates and drops one random schema.
"""

import importlib
import os
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict
from psycopg.types.json import Jsonb

from training_plan import db, garmin_push, plan_store, programs
from training_plan.api import keepalive

OLD_SCHEMA = Path(__file__).parent / "fixtures" / "schema_a58dfed.sql"
STEPS = [{"type": "interval", "duration_type": "time", "duration_value": 30}]


@pytest.fixture
def old_database(monkeypatch):
    url = os.getenv("PASSO_TEST_DATABASE_URL")
    if not url:
        pytest.skip("PASSO_TEST_DATABASE_URL non configurato: richiede PostgreSQL locale isolato")
    info = conninfo_to_dict(url)
    if info.get("host") not in ("localhost", "127.0.0.1", "::1", "/tmp", "/private/tmp") or info.get(
        "hostaddr"
    ) not in (None, "127.0.0.1", "::1"):
        pytest.fail("I test di integrazione rifiutano database remoti")
    schema = "passo_migration_" + uuid4().hex
    with psycopg.connect(url) as conn:
        conn.execute(f'CREATE SCHEMA "{schema}"')

    def connect():
        return psycopg.connect(url, options=f"-c search_path={schema} -c statement_timeout=8000 -c lock_timeout=5000")

    try:
        with connect() as conn:
            conn.execute(OLD_SCHEMA.read_text())
        monkeypatch.setattr(db, "connect", connect)
        monkeypatch.setattr(keepalive, "start", lambda: None)
        yield connect, schema
    finally:
        with psycopg.connect(url) as conn:
            conn.execute(f'DROP SCHEMA "{schema}" CASCADE')


def _day(offset):
    return (date.today() + timedelta(days=offset)).isoformat()


def _session(conn, user, plan_id, title, *, offset=1, origin="import", locked=False, sport="running", short=None):
    session_id = str(uuid4())
    conn.execute(
        """INSERT INTO plan_session(user_id,id,date,position,sport,title,description,steps,origin,locked,plan_id,
               short_variant,is_short_active)
           VALUES(%s,%s,%s,1,%s,%s,'Nota',%s,%s,%s,%s,%s,%s)""",
        [user, session_id, _day(offset), sport, title, Jsonb(STEPS), origin, locked, plan_id,
         Jsonb(short) if short else None, bool(short)],
    )
    return session_id


def _plan(conn, user, plan_id, *, active=True, goal=None, sports=("running",)):
    conn.execute(
        """INSERT INTO user_training_plan(user_id,id,name,sports,is_active,goal,skeleton,yaml_text,filename,imported_at)
           VALUES(%s,%s,%s,%s,%s,%s,%s,'sessions: []','piano.yaml','2026-01-01T00:00:00Z')""",
        [user, plan_id, f"Piano {plan_id}", Jsonb(list(sports)), active, Jsonb(goal) if goal else None,
         Jsonb({"weeks": []})],
    )


def _seed(connect):
    goal = {"race_date": _day(90), "distance_km": 21.1, "name": "Mezza"}
    ids = {}
    with connect() as conn:
        # An account whose sessions were already moved to rows: the JSON is a stale leftover
        # that must never be copied again.
        conn.execute(
            """INSERT INTO user_plan(user_id,yaml_text,sessions,imported_at,goal,sessions_migrated)
               VALUES('migrated','sessions: []',%s,'2026-01-01T00:00:00Z',%s,TRUE)""",
            [Jsonb([{"date": _day(3), "sport": "running", "title": "Vecchia copia"}]), Jsonb(goal)],
        )
        _plan(conn, "migrated", "default", goal=goal)
        _plan(conn, "migrated", "bike", active=False, sports=("cycling",))
        ids["active"] = _session(conn, "migrated", "default", "Bloccata", locked=True, origin="manual")
        ids["short"] = _session(conn, "migrated", "default", "Con breve", offset=2, origin="ai",
                                short={"title": "Breve", "steps": STEPS})
        ids["past"] = _session(conn, "migrated", "default", "Storica", offset=-40)
        ids["inactive"] = _session(conn, "migrated", "bike", "Bici", sport="cycling")
        # Orphans: sessions whose program row does not exist.
        ids["orphan"] = _session(conn, "migrated", "vecchio-import", "Orfana", offset=4)
        ids["lone"] = _session(conn, "orphan-only", "default", "Senza programma")

        # A legacy account never moved to rows at all.
        conn.execute(
            """INSERT INTO user_plan(user_id,yaml_text,sessions,imported_at)
               VALUES('legacy','sessions: []',%s,'2025-01-01T00:00:00Z')""",
            [Jsonb([{"date": _day(1), "sport": "running", "title": "Legacy uno", "steps": STEPS},
                    {"date": _day(2), "sport": "running", "title": "Legacy due"}])],
        )

        conn.execute("INSERT INTO user_goal(user_id,goal) VALUES('migrated',%s)", [Jsonb(goal)])
        for draft_id, status, extra in (("pronta", "ready", {}), ("attiva", "active", {"result": {"plan_id": "bike"}}),
                                        ("fallita", "failed", {"error": "Errore leggibile"})):
            conn.execute(
                "INSERT INTO program_draft(user_id,id,status,revision,data) VALUES('migrated',%s,%s,3,%s)",
                [draft_id, status, Jsonb({"name": draft_id, "source": "import", "mode": "new",
                                          "sessions": [], **extra})],
            )
        conn.execute("""INSERT INTO training_goal(user_id,id,data) VALUES('migrated','forza',
                        '{"type":"strength","name":"Forza","status":"active"}')""")
        conn.execute("""INSERT INTO training_goal_version(user_id,goal_id,revision,data)
                        SELECT user_id,id,revision,data FROM training_goal""")
        conn.execute("INSERT INTO program_goal(user_id,plan_id,goal_id,is_primary) VALUES('migrated','bike','forza',FALSE)")
        conn.execute("""INSERT INTO planning_constraints(user_id,revision,data)
                        VALUES('migrated',4,'{"available_days":[0,2,4]}')""")
        conn.execute("""INSERT INTO garmin_link(user_id,session_id,workout_id,scheduled_id,garmin_date,pushed_hash,status)
                        VALUES('migrated',%s,111,222,%s,'hash','ok')""", [ids["active"], _day(1)])
        conn.execute("INSERT INTO garmin_credentials(user_id,blob) VALUES('migrated','\\x0102')")
        conn.execute("INSERT INTO strava_credentials(user_id,blob) VALUES('migrated','\\x0304')")
        conn.execute("""INSERT INTO user_settings(user_id,settings) VALUES('migrated','{"units":"km","theme":"grafite"}')""")
        conn.execute("INSERT INTO ai_credit_use(user_id,kind,status,charged_at) VALUES('migrated','plan','used',now())")
    return ids


def _tables(connect, schema):
    with connect() as conn:
        rows = conn.execute(
            """SELECT table_name, array_agg(column_name::text ORDER BY ordinal_position)
               FROM information_schema.columns WHERE table_schema=%s GROUP BY table_name""",
            [schema],
        ).fetchall()
    return dict(rows)


def _snapshot(connect, tables):
    """Every row of every given table, restricted to the given columns."""
    out = {}
    with connect() as conn:
        for table, columns in tables.items():
            selected = ",".join(f'"{column}"' for column in columns)
            out[table] = Counter(
                row[0] for row in conn.execute(f'SELECT to_jsonb(t)::text FROM (SELECT {selected} FROM "{table}") t')
            )
    return out


def test_two_boots_upgrade_old_data_without_losing_or_rewriting_rows(old_database):
    connect, schema = old_database
    ids = _seed(connect)
    old_tables = _tables(connect, schema)
    before = _snapshot(connect, old_tables)
    app = importlib.import_module("training_plan.api.app")

    app._ensure_schema()
    first = _snapshot(connect, _tables(connect, schema))
    after = _snapshot(connect, old_tables)
    app._ensure_schema()

    # The second boot is a no-op on data, including the new columns and tables.
    assert _snapshot(connect, _tables(connect, schema)) == first
    assert _snapshot(connect, old_tables) == after

    # What the upgrade may add, and the two values it is expected to move.
    may_grow = {"user_training_plan", "plan_session", "training_goal", "training_goal_version",
                "program_goal", "program_goal_migration", "planning_context_revision"}
    moving = {"user_plan": "sessions_migrated", "planning_context_revision": "revision"}
    for table, column in moving.items():
        kept = {table: [c for c in old_tables[table] if c != column]}
        assert not _snapshot(connect, kept)[table].total() < before[table].total(), table
    for table, rows in before.items():
        if table in moving:
            continue
        assert not rows - after[table], f"{table}: righe perse o alterate"
        if table not in may_grow:
            assert after[table] == rows, f"{table}: righe aggiunte"

    with connect() as conn:
        plans = {(u, p): active for u, p, active in conn.execute("SELECT user_id,id,is_active FROM user_training_plan")}
        user_plan = dict(conn.execute("SELECT user_id,sessions_migrated FROM user_plan"))
        untouched = conn.execute(
            "SELECT yaml_text,sessions->0->>'title',goal->>'name' FROM user_plan WHERE user_id='migrated'"
        ).fetchone()
        sessions = conn.execute("SELECT user_id,id::text,plan_id,title FROM plan_session").fetchall()
    assert plans == {
        ("migrated", "default"): True,
        ("migrated", "bike"): False,  # existing programs keep their state
        ("migrated", "vecchio-import"): True,  # backfilled for the orphans, active
        ("orphan-only", "default"): True,
        ("legacy", "default"): True,
    }
    assert user_plan == {"migrated": True, "legacy": True}
    assert untouched == ("sessions: []", "Vecchia copia", "Mezza")
    assert {sid for user, sid, _, _ in sessions if user != "legacy"} == set(ids.values())
    assert sorted(title for user, _, _, title in sessions if user == "legacy") == ["Legacy due", "Legacy uno"]

    # Orphans stay live: listed as active and still wanted on the watch.
    active = {s["id"] for s in plan_store.list_sessions("migrated", only_active=True)}
    assert active == {ids["active"], ids["short"], ids["past"], ids["orphan"]}
    assert [s["id"] for s in plan_store.list_sessions("orphan-only", only_active=True)] == [ids["lone"]]
    assert ids["orphan"] in garmin_push.wanted_sessions("migrated", date.today())
    assert ids["lone"] in garmin_push.wanted_sessions("orphan-only", date.today())
    assert db.get_plan("orphan-only").is_active

    # Old drafts stay readable with the new defaults.
    drafts = {d["id"]: d for d in programs.list_drafts("migrated")}
    assert {key: (d["status"], d["revision"], d["kind"], d["channel"]) for key, d in drafts.items()} == {
        "pronta": ("ready", 3, "program", "yaml"),
        "attiva": ("active", 3, "program", "yaml"),
        "fallita": ("failed", 3, "program", "yaml"),
    }
    assert drafts["fallita"]["error"] == {"message": "Errore leggibile", "details": []}


BAD_GOALS = ["null", '"mezza maratona"', '["x"]', "42"]


def test_unreadable_legacy_json_neither_stops_the_boot_nor_loses_the_row(old_database):
    connect, _ = old_database
    good = {"date": _day(1), "sport": "running", "title": "Buona", "steps": STEPS, "plan_id": "gara"}
    broken = [
        "testo", None, 7, [], {}, {"date": "domani", "sport": "running", "title": "Data"},
        {"date": _day(2), "title": "Senza sport"}, {"date": _day(2), "sport": "running", "title": None},
        {"date": _day(2), "sport": "running", "title": "Fasi", "steps": "30 minuti"},
        {"date": _day(2), "sport": "running", "title": "Fase", "steps": [{"type": "interval"}]},
        {"date": _day(2), "sport": "running", "title": "Breve", "short_variant": "corta"},
        {"date": _day(2), "sport": "running", "title": "Minimo", "min_duration_minutes": "molto"},
    ]
    arrays = {"mixed": [*broken, good, {**good, "title": "Seconda", "plan_id": None}]}
    documents = {"object": {"sessions": []}, "string": "[]", "null": None}
    partial_id = str(uuid4())
    with connect() as conn:
        for user, sessions in {**arrays, **documents}.items():
            conn.execute(
                "INSERT INTO user_plan(user_id,yaml_text,sessions,imported_at) VALUES(%s,'',%s,'2025-01-01')",
                [user, Jsonb(sessions)])
        # Rows already there, never marked: one session by id, one by content.
        _session(conn, "partial", "default", "Per contenuto")
        conn.execute("UPDATE plan_session SET id=%s WHERE user_id='partial'", [partial_id])
        _session(conn, "partial", "default", "Stessa", offset=2)
        conn.execute(
            "INSERT INTO user_plan(user_id,yaml_text,sessions,imported_at) VALUES('partial','',%s,'2025-01-01')",
            [Jsonb([{**good, "id": partial_id, "title": "Rinominata"},
                    {"date": _day(2), "sport": "running", "title": "Stessa"},
                    {"date": _day(3), "sport": "running", "title": "Nuova"}])])
        for index, goal in enumerate(BAD_GOALS):
            user = f"goal-{index}"
            _plan(conn, user, "default")
            conn.execute("UPDATE user_training_plan SET goal=%s::jsonb WHERE user_id=%s", [goal, user])
            conn.execute("INSERT INTO user_goal(user_id,goal) VALUES(%s,%s::jsonb)", [user, goal])
        originals = dict(conn.execute("SELECT user_id,sessions::text FROM user_plan"))
    app = importlib.import_module("training_plan.api.app")

    app._ensure_schema()
    app._ensure_schema()

    with connect() as conn:
        assert dict(conn.execute("SELECT user_id,sessions::text FROM user_plan")) == originals
        migrated = dict(conn.execute("SELECT user_id,sessions_migrated FROM user_plan"))
        rows = conn.execute("SELECT user_id,title,plan_id FROM plan_session ORDER BY user_id,title").fetchall()
        goals = conn.execute("SELECT count(*) FROM training_goal WHERE user_id LIKE 'goal-%%'").fetchone()[0]
        links = conn.execute("SELECT count(*) FROM program_goal WHERE user_id LIKE 'goal-%%'").fetchone()[0]
    assert rows == [("mixed", "Buona", "gara"), ("mixed", "Seconda", "default"),
                    ("partial", "Nuova", "default"), ("partial", "Per contenuto", "default"),
                    ("partial", "Stessa", "default")]
    assert migrated == {"mixed": True, "partial": True, "object": False, "string": False, "null": False}
    assert (goals, links) == (0, 0)
    assert db.get_plan("mixed", "gara").is_active
    for index in range(len(BAD_GOALS)):
        user = f"goal-{index}"
        context = programs.create_draft(user, {"name": "x", "source": "ai", "inputs": {"user_prompt": "x"}})
        assert context["status"] == "draft"
        assert programs.review_activation(user, "default")["status"] in ("conflict", "insufficient_data", "compatible")
