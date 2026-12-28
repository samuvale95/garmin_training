"""No table, view or sequence of the application is reachable with Supabase's client roles.

On Supabase every object created in `public` is granted to `anon` and `authenticated`,
and PostgREST serves it to anyone holding the publishable key. These tests reproduce those
default privileges, run the API's own startup, and then look at *every* relation there is
-- so a table added without protection fails here, whoever adds it.
"""

from __future__ import annotations

import importlib
import os
import re
from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

from training_plan import account, db, plan_store, programs
from training_plan.api import keepalive

app_module = importlib.import_module("training_plan.api.app")

CLIENT_ROLES = ("anon", "authenticated")
API_ROLE = "passo_api_test"
OLD_SCHEMA = Path(__file__).parent / "fixtures" / "schema_a58dfed.sql"
SOURCES = Path(__file__).parent.parent / "training_plan"


def _ensure_role(url: str, name: str) -> None:
    with psycopg.connect(url, autocommit=True) as conn:
        if conn.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", [name]).fetchone():
            return
        if not conn.execute("SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user").fetchone()[0]:
            pytest.skip("serve CREATEROLE per simulare i ruoli Supabase")
        try:
            conn.execute(sql.SQL("CREATE ROLE {} NOLOGIN NOSUPERUSER NOBYPASSRLS").format(sql.Identifier(name)))
        except (psycopg.errors.DuplicateObject, psycopg.errors.UniqueViolation):
            pass  # another test process got there first


@pytest.fixture
def supabase_like(monkeypatch):
    """A throwaway schema, owned by a plain API role, where new objects are granted to the
    client roles exactly as Supabase does it."""
    url = os.getenv("PASSO_TEST_DATABASE_URL")
    if not url:
        pytest.skip("PASSO_TEST_DATABASE_URL non configurato: richiede PostgreSQL locale isolato")
    if conninfo_to_dict(url).get("host") not in ("localhost", "127.0.0.1", "::1", "/tmp", "/private/tmp"):
        pytest.fail("I test di integrazione rifiutano database remoti")
    for role in (*CLIENT_ROLES, API_ROLE):
        _ensure_role(url, role)
    schema = "passo_rls_" + uuid4().hex
    names = {"schema": sql.Identifier(schema), "api": sql.Identifier(API_ROLE),
             "clients": sql.SQL(", ").join(map(sql.Identifier, CLIENT_ROLES))}
    with psycopg.connect(url) as conn:
        for statement in (
            "CREATE SCHEMA {schema} AUTHORIZATION {api}",
            "GRANT USAGE ON SCHEMA {schema} TO {clients}",
            "ALTER DEFAULT PRIVILEGES FOR ROLE {api} IN SCHEMA {schema} GRANT ALL ON TABLES TO {clients}",
            "ALTER DEFAULT PRIVILEGES FOR ROLE {api} IN SCHEMA {schema} GRANT ALL ON SEQUENCES TO {clients}",
        ):
            conn.execute(sql.SQL(statement).format(**names))

    def connect(role: str = API_ROLE):
        return psycopg.connect(url, options=f"-c search_path={schema} -c role={role} -c lock_timeout=5000")

    monkeypatch.setattr(db, "connect", connect)
    monkeypatch.setattr(keepalive, "start", lambda: None)
    try:
        yield connect
    finally:
        with psycopg.connect(url) as conn:
            conn.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


def relations(connect) -> dict[str, str]:
    with connect() as conn:
        return dict(conn.execute(
            """SELECT relname, relkind FROM pg_class
               WHERE relnamespace = current_schema()::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'f', 'S')"""))


def exposed(connect) -> list[str]:
    """Every way a client role can still touch something in the schema."""
    found = []
    with connect() as conn:
        rows = conn.execute(
            """SELECT c.relname, c.relkind, c.relrowsecurity, r.rolname,
                      CASE WHEN c.relkind = 'S' THEN has_sequence_privilege(r.oid, c.oid, 'USAGE, SELECT, UPDATE')
                           ELSE has_table_privilege(r.oid, c.oid,
                                    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
                                OR has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
                      END
               FROM pg_class c CROSS JOIN pg_roles r
               WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
                 AND r.rolname = ANY(%s)""", [list(CLIENT_ROLES)]).fetchall()
    for name, kind, row_security, role, privileged in rows:
        if privileged:
            found.append(f"{role}: {name}")
        if kind in ("r", "p") and not row_security:
            found.append(f"senza RLS: {name}")
    return sorted(set(found))


def declared_relations() -> set[str]:
    pattern = re.compile(r"CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|MATERIALIZED\s+VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_]\w*)")
    return {name for path in SOURCES.rglob("*.py") for name in pattern.findall(path.read_text())}


@pytest.mark.parametrize("start", ["empty", "old"])
def test_no_relation_is_reachable_by_the_client_roles(supabase_like, start):
    connect = supabase_like
    if start == "old":
        with connect() as conn:
            conn.execute(OLD_SCHEMA.read_text())
        assert exposed(connect), "il vecchio schema doveva nascere esposto"

    app_module._ensure_schema()

    there = relations(connect)
    # A table created anywhere but at startup would escape the check below.
    assert declared_relations() - set(there) == set()
    assert exposed(connect) == []

    for role in CLIENT_ROLES:
        for name, kind in there.items():
            if kind == "S":
                continue
            for statement in ("SELECT * FROM {} LIMIT 1", "DELETE FROM {}", "INSERT INTO {} DEFAULT VALUES"):
                with connect() as conn:
                    conn.execute(sql.SQL("SET ROLE {}").format(sql.Identifier(role)))
                    with pytest.raises((psycopg.errors.InsufficientPrivilege, psycopg.errors.ObjectNotInPrerequisiteState)):
                        conn.execute(sql.SQL(statement).format(sql.Identifier(name)))
                    conn.rollback()


def test_an_unprotected_table_would_be_reported(supabase_like):
    connect = supabase_like
    app_module._ensure_schema()
    with connect() as conn:
        conn.execute("CREATE TABLE dimenticata (id BIGSERIAL PRIMARY KEY, user_id TEXT)")
    assert exposed(connect) == ["anon: dimenticata", "anon: dimenticata_id_seq", "authenticated: dimenticata",
                                "authenticated: dimenticata_id_seq", "senza RLS: dimenticata"]


def test_the_api_role_still_reads_and_writes(supabase_like):
    app_module._ensure_schema()
    app_module._ensure_schema()  # a second boot changes nothing
    with supabase_like() as conn:
        assert conn.execute(
            "SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
        ).fetchone() == (API_ROLE, False, False)

    entry = db.add_entry(user_id="u", date=date.today().isoformat(), source="manual", description="pane", kcal=100)
    assert [e.id for e in db.entries_for_date("u", entry.date)] == [entry.id]
    proposal = programs.create_draft("u", {"name": "Corse", "source": "import", "sessions": [
        {"date": (date.today() + timedelta(days=2)).isoformat(), "sport": "running", "title": "Fondo"}]})
    proposal = programs.validate_draft("u", proposal["id"], proposal["revision"])
    programs.activate_draft("u", proposal["id"], proposal["revision"], proposal["validation"]["token"], True)
    assert [s["title"] for s in plan_store.list_sessions("u", only_active=True)] == ["Fondo"]
    exported = account.export_snapshot("u", None)["data"]
    assert len(exported["plan_session"]) == len(exported["food_entry"]) == 1
