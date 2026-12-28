"""Server-held state this project keeps: the food log, and the active training plan.

Everything else Passo shows is fetched fresh from Garmin or Strava. Both tables here
broke the original no-database invariant knowingly: a food diary only has meaning
longitudinally and nothing upstream holds it, and the plan -- device-only at first --
turned out to not survive a cleared browser or a second device either. `localStorage`
stays as a same-tab-instant mirror for both; this is what makes either of them durable.

Postgres (Supabase), not SQLite: the app now runs as a stateless deployed service with
several people behind the same backend, so the database has to live somewhere every
instance can reach, not next to one process on one disk. `psycopg` directly, no ORM --
the same discipline as before, just against a different engine. Every function takes a
`user_id` (the Supabase auth subject), because more than one person's diary now lives
in this one table.

The full-resolution photo is never written anywhere: those bytes go to the vision model
in memory (see `llm.estimate_macros_from_photo`) and are discarded the moment that call
returns. A separate, low-quality thumbnail -- generated client-side, a few KB, only ever
good enough for the meal-list icon -- is persisted in `thumbnail` so a logged meal has a
picture to show without the original ever touching disk.
"""

from __future__ import annotations

import os
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date as date_type
from datetime import datetime, timezone
from typing import Any, Literal

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.rows import DictRow, dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from .models import canonical_sports

SCHEMA = """
CREATE TABLE IF NOT EXISTS food_entry (
  id           BIGSERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL,
  date         TEXT NOT NULL,
  logged_at    TEXT NOT NULL,
  source       TEXT NOT NULL,
  description  TEXT,
  kcal         DOUBLE PRECISION,
  carb_g       DOUBLE PRECISION,
  protein_g    DOUBLE PRECISION,
  fat_g        DOUBLE PRECISION,
  confidence   TEXT,
  corrected    BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_food_entry_user_date ON food_entry(user_id, date);
ALTER TABLE food_entry ADD COLUMN IF NOT EXISTS thumbnail BYTEA;
ALTER TABLE food_entry ADD COLUMN IF NOT EXISTS portion DOUBLE PRECISION NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS food_confirmation (
 user_id TEXT NOT NULL,request_id UUID NOT NULL,entry_id BIGINT NOT NULL,
 payload_hash TEXT NOT NULL,PRIMARY KEY(user_id,request_id)
);

CREATE TABLE IF NOT EXISTS user_plan (
  user_id      TEXT PRIMARY KEY,
  yaml_text    TEXT NOT NULL,
  sessions     JSONB NOT NULL,
  filename     TEXT,
  imported_at  TEXT NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The race the plan is written for: {race_date, distance_km, name, target_time_seconds}.
-- Nullable, and added separately from the table above so an existing row keeps working
-- -- a plan without a goal is the normal case, not a broken one.
ALTER TABLE user_plan ADD COLUMN IF NOT EXISTS goal JSONB;

-- Multi-plan support: allows multiple named plans (e.g. Running, Strength, Triathlon),
-- each with its own sports list, status, skeleton and goal.
CREATE TABLE IF NOT EXISTS user_training_plan (
  user_id      TEXT NOT NULL,
  id           TEXT NOT NULL DEFAULT 'default',
  name         TEXT NOT NULL DEFAULT 'Piano Principale',
  sports       JSONB NOT NULL DEFAULT '["running"]'::jsonb,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  goal         JSONB,
  skeleton     JSONB,
  yaml_text    TEXT NOT NULL DEFAULT '',
  filename     TEXT,
  imported_at  TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_user_training_plan_active ON user_training_plan(user_id, is_active);

-- Which programs go on by themselves, how far their sessions are written and who is
-- writing the next ones (`renewal`).
CREATE TABLE IF NOT EXISTS plan_renewal (
  user_id       TEXT NOT NULL,
  plan_id       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'on' CHECK (status IN ('on', 'ask', 'off', 'done')),
  config        JSONB NOT NULL DEFAULT '{}'::jsonb,
  covered_until DATE NOT NULL,
  retry_after   TIMESTAMPTZ,
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT,
  lease_token   TEXT,
  lease_until   TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, plan_id)
);

-- The race named without a plan behind it yet: `user_plan.goal` needs a plan row to hang
-- off, and a live Garmin-calendar-only account has none. Same shape as that column,
-- its own table so a goal can exist before -- or after -- a plan does. `save_plan`
-- carries a row from here into the new plan and clears it (see routes_plan.py); nothing
-- else reads this table once a plan exists.
-- The generated plan's skeleton, `{inputs, weeks}` (see `plan_skeleton.py`): stored so the
-- progression builds from one generation to the next instead of re-basing each time.
ALTER TABLE user_plan ADD COLUMN IF NOT EXISTS skeleton JSONB;

CREATE TABLE IF NOT EXISTS user_goal (
  user_id      TEXT PRIMARY KEY,
  goal         JSONB NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS narrative_cache (
  namespace    TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  cache_key    TEXT NOT NULL,
  narrative    JSONB NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (namespace, user_id, cache_key)
);
CREATE INDEX IF NOT EXISTS idx_narrative_cache_lookup ON narrative_cache(namespace, user_id, cache_key);
"""

Confidence = Literal["low", "medium", "high"]
# "text": a meal the user typed out and the model read (see `llm.estimate_macros_from_text`).
# It is its own source rather than "manual" because the numbers are an estimate, not
# something a human stated -- exactly the distinction `corrected` draws elsewhere.
Source = Literal["photo", "manual", "text"]


@dataclass
class FoodEntry:
    id: int
    date: str
    logged_at: str
    source: str
    description: str | None
    kcal: float | None
    carb_g: float | None
    protein_g: float | None
    fat_g: float | None
    confidence: str | None
    # True once the user has edited the numbers. Kept because it is the difference
    # between a figure someone confirmed and a figure a model guessed, and any later
    # analysis over this table has to be able to tell them apart.
    corrected: bool
    # The thumbnail itself, not a reference to it: every route here requires a bearer
    # token (see `api/auth.py`), which a plain `<img src>` cannot attach, so there is no
    # authenticated-by-id endpoint to point at. The bytes travel inside the same JSON
    # response the client already fetches with `Authorization` set, and become a
    # `data:` URI at the schema layer (`schemas.FoodEntryOut.from_model`).
    thumbnail: bytes | None
    # How much of what was photographed or described was actually eaten, as a multiple
    # of it (0.5 = half the plate, 2 = two of them). The macros above are already
    # scaled by it -- they are always what was eaten -- so every sum over this table
    # stays a plain SUM; this only remembers the factor so the next change of portion
    # can rescale from it instead of compounding a guess.
    portion: float = 1.0

    @classmethod
    def from_row(cls, row: DictRow) -> "FoodEntry":
        return cls(
            id=row["id"],
            date=row["date"],
            logged_at=row["logged_at"],
            source=row["source"],
            description=row["description"],
            kcal=row["kcal"],
            carb_g=row["carb_g"],
            protein_g=row["protein_g"],
            fat_g=row["fat_g"],
            confidence=row["confidence"],
            corrected=bool(row["corrected"]),
            thumbnail=bytes(row["thumbnail"]) if row["thumbnail"] is not None else None,
            portion=row["portion"],
        )


def _database_url() -> str:
    """Read from the environment on every call, not captured at import: tests point it
    at a throwaway database per run, and a module-level constant would freeze the
    first one."""
    url = os.getenv("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is not configured (Supabase Postgres connection string)")
    return url


_pool: ConnectionPool | None = None


def _get_pool() -> ConnectionPool:
    """A lazily-opened, process-wide connection pool.

    Unlike the local SQLite file this replaced, every query here is a network
    round-trip to Supabase -- opening a fresh TLS connection per call (the old "cheap
    against a local file" reasoning) would make every request pay a full handshake.
    The pool is safe to share across FastAPI's threadpool threads; `psycopg_pool`
    hands out one physical connection per checkout and returns it on release.

    **Server-side prepared statements are switched off**, and that is not a tuning
    choice. Supabase's connection string is the transaction-mode pooler, where a
    "connection" is a slot that pgbouncer multiplexes across backends: psycopg3
    auto-prepares a statement once it has seen it five times, the prepared name is
    scoped to a backend the pooler may hand to someone else, and the sixth execution
    comes back `DuplicatePreparedStatement: prepared statement "_pg3_0" already exists`.
    It surfaces only after a handful of identical queries, which is why it looked like
    a flaky test rather than a broken write path.
    """
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            conninfo=_database_url(),
            min_size=1,
            max_size=5,
            open=True,
            configure=_configure_connection,
            # Ping before handing a connection out. Supabase closes idle pooled
            # connections, and without this the pool cheerfully serves a dead socket --
            # which surfaces as `server closed the connection unexpectedly` on the first
            # query after a quiet spell, and killed an hour-long backfill mid-run.
            check=ConnectionPool.check_connection,
        )
    return _pool


def close_pool() -> None:
    """Close the pool and forget it, so that the next `connect` opens a fresh one. What a
    one-shot command calls before exiting, or the pool's threads complain."""
    global _pool
    if _pool is not None:
        pool, _pool = _pool, None
        pool.close()


def _configure_connection(conn: psycopg.Connection) -> None:
    conn.prepare_threshold = None


def connect() -> psycopg.Connection:
    """A pooled, initialised connection, checked out as a context manager by callers.

    Schema creation runs once per process (`ensure_schema`, called from the API
    startup), not on every call the way the SQLite version did -- a `CREATE TABLE IF
    NOT EXISTS` is cheap locally but is now a network round-trip too, and this table's
    shape only ever changes at deploy time.
    """
    return _get_pool().connection()


@contextmanager
def advisory_session_lock(key: str, *, url: str | None = None):
    """Keep the same PostgreSQL session for both advisory lock calls."""
    params = conninfo_to_dict(url or _database_url())
    if params.get("port") == "6543":
        if ".pooler.supabase.com" not in params.get("host", ""):
            raise RuntimeError("Configura una connessione PostgreSQL in modalità sessione per il lock")
        params["port"] = "5432"
    params.setdefault("connect_timeout", "5")
    with psycopg.connect(make_conninfo(**params), autocommit=True) as conn:
        with conn.transaction():
            conn.execute("SET LOCAL statement_timeout = '5s'")
            acquired = conn.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))", [key]).fetchone()[0]
        try:
            yield acquired
        finally:
            if acquired:
                with conn.transaction():
                    conn.execute("SET LOCAL statement_timeout = '5s'")
                    conn.execute("SELECT pg_advisory_unlock(hashtextextended(%s, 0))", [key])


def schema_step(name, migrate) -> None:
    """Serialize a DDL step separately from business locks and retry short lock waits."""
    deadline = time.monotonic() + 10
    while True:
        try:
            with connect() as conn:
                # Take the schema lock before any table locks, even on a fresh install.
                conn.execute("SET LOCAL lock_timeout = '250ms'")
                conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(current_schema() || ':' || %s, 0))",
                             [name])
                migrate(conn)
            return
        except psycopg.errors.LockNotAvailable:
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.05)


def can_manage_relation(conn, name: str) -> bool:
    row = conn.execute(
        """SELECT r.rolsuper OR pg_has_role(r.oid, t.relowner, 'USAGE')
           FROM pg_class t JOIN pg_roles r ON r.rolname = current_user
           WHERE t.oid = to_regclass(quote_ident(%s))""",
        [name],
    ).fetchone()
    return row is None or row[0]


def ensure_trigger(conn, table, name, function, *, timing, events, level, trigger_type):
    existing = conn.execute(
        """SELECT tgenabled, tgtype = %s AND tgfoid = to_regprocedure(%s)
                    AND tgnargs = 0 AND tgattr = ''::int2vector AND tgqual IS NULL
           FROM pg_trigger WHERE tgrelid = to_regclass(quote_ident(%s)) AND tgname = %s""",
        [trigger_type, f"{function}()", table, name],
    ).fetchone()
    if not existing or not existing[1]:
        conn.execute(sql.SQL("CREATE OR REPLACE TRIGGER {} {} {} ON {} FOR EACH {} EXECUTE FUNCTION {}()").format(
            sql.Identifier(name), sql.SQL(timing), sql.SQL(events), sql.Identifier(table),
            sql.SQL(level), sql.Identifier(function),
        ))
    if existing and existing[0] not in ("O", "A"):
        conn.execute(sql.SQL("ALTER TABLE {} ENABLE TRIGGER {}").format(sql.Identifier(table), sql.Identifier(name)))


def revoke_client_roles(conn, relation: str, *, kind: str = "TABLE") -> None:
    clients = conn.execute("SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')")
    grantees = sql.SQL(", ").join([sql.SQL("PUBLIC"), *(sql.Identifier(role) for (role,) in clients)])
    conn.execute(
        sql.SQL("REVOKE ALL ON {} {} FROM {}").format(sql.SQL(kind), sql.Identifier(relation), grantees)
    )


def restrict_client_roles(conn, *tables: str) -> None:
    """These tables are accessed by the API database role. Their sequences go with them:
    on Supabase the default privileges would let a client role `setval` an id counter."""
    roles = [row[0] for row in conn.execute(
        "SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')"
    )]
    for name in tables:
        table = sql.Identifier(name)
        if not conn.execute("SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass(quote_ident(%s))",
                            [name]).fetchone()[0]:
            conn.execute(sql.SQL("ALTER TABLE {} ENABLE ROW LEVEL SECURITY").format(table))
        conn.execute(sql.SQL("REVOKE ALL ON TABLE {} FROM PUBLIC").format(table))
        for role in roles:
            conn.execute(sql.SQL("REVOKE ALL ON TABLE {} FROM {}").format(table, sql.Identifier(role)))
        sequences = conn.execute(
            """SELECT n.nspname, s.relname FROM pg_depend d
               JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S'
               JOIN pg_namespace n ON n.oid = s.relnamespace
               WHERE d.refobjid = to_regclass(quote_ident(%s)) AND d.deptype IN ('a', 'i')""",
            (name,),
        ).fetchall()
        for schema, sequence in sequences:
            for role in [sql.SQL("PUBLIC"), *map(sql.Identifier, roles)]:
                conn.execute(sql.SQL("REVOKE ALL ON SEQUENCE {} FROM {}").format(sql.Identifier(schema, sequence), role))


def ensure_schema() -> None:
    from .admins import restrict_api_tables

    def ddl(conn):
        conn.execute(SCHEMA)
        restrict_api_tables(conn, "food_entry", "food_confirmation", "user_plan", "user_training_plan",
                            "plan_renewal", "user_goal", "narrative_cache")

    schema_step("base-schema", ddl)
    with connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(730297432560)")
        # Migrate existing user_plan rows into user_training_plan if not present
        conn.execute(
            """INSERT INTO user_training_plan (user_id, id, name, sports, is_active, goal, skeleton, yaml_text, filename, imported_at)
               SELECT user_id, 'default', 'Piano Principale', '["running"]'::jsonb, TRUE, goal, skeleton, yaml_text, filename, imported_at
               FROM user_plan legacy
               WHERE NOT EXISTS (SELECT 1 FROM user_training_plan p WHERE p.user_id = legacy.user_id AND p.id = 'default')
               ON CONFLICT (user_id, id) DO NOTHING"""
        )


def add_entry(
    *,
    user_id: str,
    date: str,
    source: Source,
    description: str | None = None,
    kcal: float | None = None,
    carb_g: float | None = None,
    protein_g: float | None = None,
    fat_g: float | None = None,
    confidence: Confidence | None = None,
    corrected: bool = False,
    thumbnail: bytes | None = None,
) -> FoodEntry:
    logged_at = datetime.now(timezone.utc).isoformat()
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """INSERT INTO food_entry
                   (user_id, date, logged_at, source, description, kcal, carb_g, protein_g, fat_g,
                    confidence, corrected, thumbnail)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   RETURNING *""",
                (
                    user_id,
                    date,
                    logged_at,
                    source,
                    description,
                    kcal,
                    carb_g,
                    protein_g,
                    fat_g,
                    confidence,
                    corrected,
                    thumbnail,
                ),
            )
            row = cur.fetchone()
    return FoodEntry.from_row(row)


def get_entry(user_id: str, entry_id: int) -> FoodEntry | None:
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "SELECT * FROM food_entry WHERE id = %s AND user_id = %s", (entry_id, user_id)
            )
            row = cur.fetchone()
    return FoodEntry.from_row(row) if row else None


def entries_for_date(user_id: str, date: str) -> list[FoodEntry]:
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "SELECT * FROM food_entry WHERE user_id = %s AND date = %s ORDER BY logged_at",
                (user_id, date),
            )
            rows = cur.fetchall()
    return [FoodEntry.from_row(row) for row in rows]


def entries_between(user_id: str, start: date_type, end: date_type) -> list[FoodEntry]:
    """Every entry in a date range, newest day first and, within a day, newest first --
    the order the meal diary reads in. One query instead of the per-day fetch the diary
    would otherwise make for every day on screen."""
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """SELECT * FROM food_entry
                   WHERE user_id = %s AND date BETWEEN %s AND %s
                   ORDER BY date DESC, logged_at DESC""",
                (user_id, start.isoformat(), end.isoformat()),
            )
            rows = cur.fetchall()
    return [FoodEntry.from_row(row) for row in rows]


# The fields a correction may touch. `source`, `date` and `logged_at` are not among them:
# an edit changes what was eaten, never when it was logged or how it got here.
EDITABLE_FIELDS = ("description", "kcal", "carb_g", "protein_g", "fat_g")
MACRO_FIELDS = ("kcal", "carb_g", "protein_g", "fat_g")


def update_entry(user_id: str, entry_id: int, **fields: Any) -> FoodEntry | None:
    """Apply a correction and/or a change of portion.

    A correction marks the entry `corrected`, permanently. That flag is the point of the
    operation as much as the new numbers are: it records that a human looked at this
    row, which is the only thing that separates a measured figure from a guessed one
    once both are sitting in the same table.

    A change of `portion` alone does **not**: saying "I ate half of it" is not checking
    the model's numbers, it is scaling them. Every macro the same call does not set
    explicitly is rescaled by new/old portion, in the same statement (the right-hand
    side of an UPDATE reads the row as it was, so `portion` there is the old one).
    Macros the call does set are taken as already meaning the new portion -- they are
    what the user sees on screen and typed in.
    """
    updates = {k: v for k, v in fields.items() if k in EDITABLE_FIELDS}
    portion = fields.get("portion")
    if not updates and portion is None:
        return get_entry(user_id, entry_id)

    assignments = [f"{key} = %s" for key in updates]
    params: list[Any] = list(updates.values())
    if portion is not None:
        for macro in MACRO_FIELDS:
            if macro not in updates:
                assignments.append(f"{macro} = {macro} * %s / portion")
                params.append(portion)
        assignments.append("portion = %s")
        params.append(portion)
    if updates:
        assignments.append("corrected = TRUE")

    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                f"UPDATE food_entry SET {', '.join(assignments)} "
                "WHERE id = %s AND user_id = %s RETURNING *",
                (*params, entry_id, user_id),
            )
            row = cur.fetchone()
    return FoodEntry.from_row(row) if row else None


def delete_entry(user_id: str, entry_id: int) -> bool:
    with connect() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM food_entry WHERE id = %s AND user_id = %s", (entry_id, user_id))
            deleted = cur.rowcount > 0
    return deleted


def totals_for_date(user_id: str, date: str) -> dict[str, float]:
    """Summed macros for a day. Missing values count as zero -- a manual entry with only
    carbohydrates filled in is still a real entry."""
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """SELECT COALESCE(SUM(kcal), 0)      AS kcal,
                          COALESCE(SUM(carb_g), 0)    AS carb_g,
                          COALESCE(SUM(protein_g), 0) AS protein_g,
                          COALESCE(SUM(fat_g), 0)     AS fat_g,
                          COUNT(*)                    AS entries
                   FROM food_entry WHERE user_id = %s AND date = %s""",
                (user_id, date),
            )
            row = cur.fetchone()
    return {
        "kcal": round(row["kcal"], 1),
        "carb_g": round(row["carb_g"], 1),
        "protein_g": round(row["protein_g"], 1),
        "fat_g": round(row["fat_g"], 1),
        "entries": row["entries"],
    }


def totals_between(user_id: str, start: date_type, end: date_type) -> list[dict[str, Any]]:
    """Per-day totals across a range, including the days with nothing logged.

    The empty days are returned on purpose: the history strip is a picture of
    consistency, and a chart that silently skips the days you forgot to log would be a
    flattering lie about exactly the thing it exists to show.
    """
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """SELECT date,
                          COALESCE(SUM(kcal), 0)      AS kcal,
                          COALESCE(SUM(carb_g), 0)    AS carb_g,
                          COALESCE(SUM(protein_g), 0) AS protein_g,
                          COALESCE(SUM(fat_g), 0)     AS fat_g,
                          COUNT(*)                    AS entries
                   FROM food_entry
                   WHERE user_id = %s AND date BETWEEN %s AND %s
                   GROUP BY date""",
                (user_id, start.isoformat(), end.isoformat()),
            )
            rows = cur.fetchall()

    by_date = {row["date"]: row for row in rows}
    days: list[dict[str, Any]] = []
    current = start
    while current <= end:
        key = current.isoformat()
        row = by_date.get(key)
        days.append(
            {
                "date": key,
                "kcal": round(row["kcal"], 1) if row else 0.0,
                "carb_g": round(row["carb_g"], 1) if row else 0.0,
                "protein_g": round(row["protein_g"], 1) if row else 0.0,
                "fat_g": round(row["fat_g"], 1) if row else 0.0,
                "entries": row["entries"] if row else 0,
            }
        )
        current = date_type.fromordinal(current.toordinal() + 1)
    return days


# ---- the active training plan ----------------------------------------------------------------


@dataclass
class UserPlan:
    yaml_text: str
    sessions: list[dict[str, Any]]
    filename: str | None
    imported_at: str
    goal: dict[str, Any] | None = None
    id: str = "default"
    name: str = "Piano Principale"
    sports: list[str] = field(default_factory=lambda: ["running"])
    is_active: bool = True
    skeleton: dict[str, Any] | None = None

    @classmethod
    def from_row(cls, row: DictRow) -> "UserPlan":
        raw_sports = row.get("sports")
        if isinstance(raw_sports, list):
            sports = raw_sports
        elif isinstance(raw_sports, str):
            try:
                import json

                sports = json.loads(raw_sports)
            except Exception:
                sports = ["running"]
        else:
            sports = ["running"]

        return cls(
            yaml_text=row.get("yaml_text") or "",
            sessions=row.get("sessions") or [],
            filename=row.get("filename"),
            imported_at=row.get("imported_at") or "",
            goal=row.get("goal"),
            id=row.get("id") or "default",
            name=row.get("name") or "Piano Principale",
            sports=canonical_sports(sports) if isinstance(sports, list) else sports,
            is_active=bool(row.get("is_active", True)),
            skeleton=row.get("skeleton"),
        )


def get_plan(user_id: str, plan_id: str | None = None) -> UserPlan | None:
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            if plan_id is not None:
                cur.execute("SELECT * FROM user_training_plan WHERE user_id = %s AND id = %s", (user_id, plan_id))
                row = cur.fetchone()
                return UserPlan.from_row(row) if row else None
            else:
                cur.execute(
                    "SELECT * FROM user_training_plan WHERE user_id = %s ORDER BY (is_active AND id = 'default') DESC, is_active DESC, updated_at DESC LIMIT 1",
                    (user_id,),
                )
                row = cur.fetchone()
                return UserPlan.from_row(row) if row else None


def list_plans(user_id: str) -> list[UserPlan]:
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "SELECT * FROM user_training_plan WHERE user_id = %s ORDER BY is_active DESC, updated_at DESC",
                (user_id,),
            )
            rows = cur.fetchall()
            return [UserPlan.from_row(r) for r in rows]


def get_active_plans(user_id: str) -> list[UserPlan]:
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "SELECT * FROM user_training_plan WHERE user_id = %s AND is_active = TRUE ORDER BY updated_at DESC",
                (user_id,),
            )
            rows = cur.fetchall()
            return [UserPlan.from_row(r) for r in rows]


def set_plan_active(user_id: str, plan_id: str, is_active: bool) -> bool:
    with connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE user_training_plan SET is_active = %s, updated_at = now() WHERE user_id = %s AND id = %s",
                (is_active, user_id, plan_id),
            )
            return cur.rowcount > 0


def save_plan(
    *,
    user_id: str,
    yaml_text: str,
    filename: str | None,
    imported_at: str,
    goal: dict[str, Any] | None = None,
    plan_id: str = "default",
    name: str | None = None,
    sports: list[str] | None = None,
    is_active: bool = True,
    skeleton: dict[str, Any] | None = None,
) -> UserPlan:
    """The plan-level facts: the last imported file, and the goal. The sessions are
    `plan_store`'s."""
    if not sports:
        sports = ["running"]
    if not name:
        name = "Piano Principale" if plan_id == "default" else f"Piano {plan_id}"

    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            if goal is None:
                cur.execute("SELECT 1 FROM user_training_plan WHERE user_id = %s AND id = %s", (user_id, plan_id))
                is_first_save = cur.fetchone() is None
                if is_first_save:
                    cur.execute("SELECT goal FROM user_goal WHERE user_id = %s", (user_id,))
                    standalone = cur.fetchone()
                    if standalone:
                        goal = standalone["goal"]
                        cur.execute("DELETE FROM user_goal WHERE user_id = %s", (user_id,))

            cur.execute(
                """INSERT INTO user_training_plan
                   (user_id, id, name, sports, is_active, goal, skeleton, yaml_text, filename, imported_at, updated_at)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                   ON CONFLICT (user_id, id) DO UPDATE SET
                     name = EXCLUDED.name,
                     sports = EXCLUDED.sports,
                     is_active = EXCLUDED.is_active,
                     yaml_text = EXCLUDED.yaml_text,
                     filename = EXCLUDED.filename,
                     imported_at = EXCLUDED.imported_at,
                     goal = COALESCE(EXCLUDED.goal, user_training_plan.goal),
                     skeleton = COALESCE(EXCLUDED.skeleton, user_training_plan.skeleton),
                     updated_at = now()
                   RETURNING *""",
                (
                    user_id,
                    plan_id,
                    name,
                    Jsonb(sports),
                    is_active,
                    Jsonb(goal) if goal else None,
                    Jsonb(skeleton) if skeleton else None,
                    yaml_text,
                    filename,
                    imported_at,
                ),
            )
            row = cur.fetchone()

            # Keep legacy user_plan in sync when modifying default plan
            if plan_id == "default":
                cur.execute(
                    """INSERT INTO user_plan (user_id, yaml_text, sessions, filename, imported_at, goal, updated_at, sessions_migrated)
                       VALUES (%s, %s, '[]'::jsonb, %s, %s, %s, now(), TRUE)
                       ON CONFLICT (user_id) DO UPDATE SET
                         yaml_text = EXCLUDED.yaml_text,
                         filename = EXCLUDED.filename,
                         imported_at = EXCLUDED.imported_at,
                         goal = EXCLUDED.goal,
                         updated_at = now()""",
                    (user_id, yaml_text, filename, imported_at, Jsonb(goal) if goal else None),
                )
    return UserPlan.from_row(row)


def ensure_plan(user_id: str, plan_id: str = "default", name: str = "Piano Principale") -> None:
    """A plan row for a user who starts adding sessions with no file ever imported."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with connect() as conn:
        conn.execute(
            """INSERT INTO user_training_plan (user_id, id, name, sports, is_active, yaml_text, filename, imported_at)
               VALUES (%s, %s, %s, '["running"]'::jsonb, TRUE, '', NULL, %s)
               ON CONFLICT (user_id, id) DO NOTHING""",
            (user_id, plan_id, name, now_iso),
        )
        if plan_id == "default":
            conn.execute(
                """INSERT INTO user_plan (user_id, yaml_text, sessions, filename, imported_at, sessions_migrated)
                   VALUES (%s, '', '[]'::jsonb, NULL, %s, TRUE)
                   ON CONFLICT (user_id) DO NOTHING""",
                (user_id, now_iso),
            )


def delete_plan(user_id: str, plan_id: str | None = None) -> bool:
    with connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT pg_advisory_xact_lock(730297432560)")
            if plan_id is not None:
                cur.execute("SELECT 1 FROM user_training_plan WHERE user_id=%s AND id=%s", [user_id, plan_id])
                if cur.fetchone() is None:
                    return False
            if plan_id is None:
                cur.execute("DELETE FROM program_goal WHERE user_id = %s", (user_id,))
                cur.execute("DELETE FROM user_plan WHERE user_id = %s", (user_id,))
                cur.execute("DELETE FROM user_training_plan WHERE user_id = %s", (user_id,))
                cur.execute("DELETE FROM plan_renewal WHERE user_id = %s", (user_id,))
                cur.execute("DELETE FROM plan_session WHERE user_id = %s", (user_id,))
            else:
                cur.execute("DELETE FROM program_goal WHERE user_id = %s AND plan_id = %s", (user_id, plan_id))
                cur.execute("DELETE FROM user_training_plan WHERE user_id = %s AND id = %s", (user_id, plan_id))
                cur.execute("DELETE FROM plan_renewal WHERE user_id = %s AND plan_id = %s", (user_id, plan_id))
                cur.execute("DELETE FROM plan_session WHERE user_id = %s AND plan_id = %s", (user_id, plan_id))
                if plan_id == "default":
                    cur.execute("DELETE FROM user_plan WHERE user_id = %s", (user_id,))
    return True


# ---- the race goal, before any plan exists to hold it ------------------------------------------


def get_standalone_goal(user_id: str) -> dict[str, Any] | None:
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute("SELECT goal FROM user_goal WHERE user_id = %s", (user_id,))
            row = cur.fetchone()
    return row["goal"] if row else None


def set_standalone_goal(user_id: str, goal: dict[str, Any] | None) -> dict[str, Any] | None:
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            if goal is None:
                cur.execute("DELETE FROM user_goal WHERE user_id = %s", (user_id,))
                return None
            cur.execute(
                """INSERT INTO user_goal (user_id, goal, updated_at) VALUES (%s, %s, now())
                   ON CONFLICT (user_id) DO UPDATE SET goal = EXCLUDED.goal, updated_at = now()
                   RETURNING goal""",
                (user_id, Jsonb(goal)),
            )
            row = cur.fetchone()
    return row["goal"]


def current_goal(user_id: str, plan_id: str | None = None) -> dict[str, Any] | None:
    """The race the user is training for: the specified or active plan's goal, or the one set before a plan."""
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            if plan_id is not None:
                cur.execute("SELECT goal FROM user_training_plan WHERE user_id = %s AND id = %s", (user_id, plan_id))
                row = cur.fetchone()
                if row:
                    return row["goal"]
                # An explicit unknown program must not borrow another program’s goal.
                return None
            else:
                cur.execute(
                    "SELECT goal FROM user_training_plan WHERE user_id = %s AND is_active = TRUE AND goal IS NOT NULL ORDER BY (id = 'default') DESC LIMIT 1",
                    (user_id,),
                )
                row = cur.fetchone()
                if row and row["goal"]:
                    return row["goal"]

            cur.execute("SELECT goal FROM user_plan WHERE user_id = %s", (user_id,))
            row = cur.fetchone()
            if row is not None and row["goal"]:
                return row["goal"]
            cur.execute("SELECT goal FROM user_goal WHERE user_id = %s", (user_id,))
            row = cur.fetchone()
    return row["goal"] if row else None


# ---- the generated plan's skeleton -------------------------------------------------------------


def get_skeleton(user_id: str, plan_id: str = "default") -> dict[str, Any] | None:
    with connect() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute("SELECT skeleton FROM user_training_plan WHERE user_id = %s AND id = %s", (user_id, plan_id))
            row = cur.fetchone()
            if row and row["skeleton"]:
                return row["skeleton"]
            cur.execute("SELECT skeleton FROM user_plan WHERE user_id = %s", (user_id,))
            row = cur.fetchone()
    return row["skeleton"] if row else None


def save_skeleton(user_id: str, skeleton: dict[str, Any], plan_id: str = "default") -> None:
    ensure_plan(user_id, plan_id=plan_id)
    with connect() as conn:
        conn.execute(
            "UPDATE user_training_plan SET skeleton = %s, updated_at = now() WHERE user_id = %s AND id = %s",
            (Jsonb(skeleton), user_id, plan_id),
        )
        if plan_id == "default":
            conn.execute(
                "UPDATE user_plan SET skeleton = %s, updated_at = now() WHERE user_id = %s",
                (Jsonb(skeleton), user_id),
            )


# ---- persistent AI narrative cache -------------------------------------------------------------


def get_narrative_cache(namespace: str, user_id: str, cache_key: str) -> dict[str, Any] | None:
    """Read a cached AI narrative response from Postgres, returning None if expired or missing."""
    try:
        with connect() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """SELECT narrative FROM narrative_cache
                       WHERE namespace = %s AND user_id = %s AND cache_key = %s AND expires_at > now()""",
                    (namespace, user_id, cache_key),
                )
                row = cur.fetchone()
                return row["narrative"] if row else None
    except Exception:
        return None


def put_narrative_cache(namespace: str, user_id: str, cache_key: str, narrative: dict[str, Any], ttl_seconds: float) -> None:
    """Store an AI narrative response in Postgres with an expiration timestamp."""
    try:
        with connect() as conn:
            conn.execute(
                """INSERT INTO narrative_cache (namespace, user_id, cache_key, narrative, expires_at, created_at)
                   VALUES (%s, %s, %s, %s, now() + (%s || ' seconds')::interval, now())
                   ON CONFLICT (namespace, user_id, cache_key) DO UPDATE SET
                     narrative = EXCLUDED.narrative,
                     expires_at = EXCLUDED.expires_at,
                     created_at = now()""",
                (namespace, user_id, cache_key, Jsonb(narrative), str(int(ttl_seconds))),
            )
    except Exception:
        pass


def invalidate_narrative_cache(namespaces: list[str], user_id: str) -> None:
    """Delete cached AI narratives for the given namespaces and user."""
    try:
        with connect() as conn:
            conn.execute(
                "DELETE FROM narrative_cache WHERE user_id = %s AND namespace = ANY(%s)",
                (user_id, namespaces),
            )
    except Exception:
        pass


def confirm_food_entry(*,user_id: str,request_id: str,date: str,source: str,description=None,
                       kcal=None,carb_g=None,protein_g=None,fat_g=None,confidence=None,
                       corrected=True,portion=1.0,thumbnail=None) -> FoodEntry:
    """One confirmed row per user/request even after a lost response or double tap."""
    import hashlib
    import json
    payload_hash=hashlib.sha256(json.dumps([date,source,description,kcal,carb_g,protein_g,fat_g,
                                           confidence,corrected,portion,
                                           hashlib.sha256(thumbnail).hexdigest() if thumbnail else None],sort_keys=True).encode()).hexdigest()
    with connect() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        # Stable per-request advisory lock serializes only confirmation retries.
        lock=int(hashlib.sha256((user_id+request_id).encode()).hexdigest()[:15],16)
        cur.execute("SELECT pg_advisory_xact_lock(%s)",[lock])
        cur.execute("SELECT entry_id,payload_hash FROM food_confirmation WHERE user_id=%s AND request_id=%s",[user_id,request_id])
        previous=cur.fetchone()
        if previous:
            if previous["payload_hash"]!=payload_hash:
                raise ValueError("La stessa conferma contiene dati differenti: ricarica prima di riprovare")
            cur.execute("SELECT * FROM food_entry WHERE user_id=%s AND id=%s",[user_id,previous["entry_id"]])
            row=cur.fetchone()
            if row is None: raise ValueError("La registrazione confermata è stata eliminata")
            return FoodEntry.from_row(row)
        cur.execute("""INSERT INTO food_entry(user_id,date,logged_at,source,description,kcal,carb_g,
          protein_g,fat_g,confidence,corrected,portion,thumbnail)
          VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
          [user_id,date,datetime.now(timezone.utc).isoformat(),source,description,kcal,carb_g,
           protein_g,fat_g,confidence,corrected,portion,thumbnail])
        row=cur.fetchone()
        cur.execute("INSERT INTO food_confirmation(user_id,request_id,entry_id,payload_hash) VALUES(%s,%s,%s,%s)",
                    [user_id,request_id,row["id"],payload_hash])
        return FoodEntry.from_row(row)
