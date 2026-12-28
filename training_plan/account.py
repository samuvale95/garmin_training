"""Deleting an account: every row the user owns, their Garmin/Strava credentials, and an
audit line that says it happened.

Which tables: every base table in the app's schema with a `user_id` column, discovered at
delete time rather than listed here. A list would be one more place to remember when a
table is added, and the failure mode of forgetting is data kept after the user asked for
it to be gone. The credentials (`garmin_credentials`, `strava_credentials`) are such
tables, so the tokens go with everything else, in the same transaction: either all of it
is gone or none of it is.

Deletion permanently retires the Passo account ID and removes the matching identity
when Supabase Auth shares this database. Workouts already pushed to Garmin and global
agent tables are outside the Passo account data removed here.

Guards: the phrase `ELIMINA` must be sent, the user id only ever comes from the verified
token (there is no parameter naming whom to delete), and the last remaining admin cannot
delete themselves -- that would leave nobody able to open the admin pages.
"""

from __future__ import annotations

import base64
import logging
import math
import os
import re
from collections.abc import Callable
from datetime import date, datetime, time
from decimal import Decimal
from time import monotonic, sleep
from typing import Any
from uuid import UUID

from psycopg import sql
from psycopg.errors import DeadlockDetected, ForeignKeyViolation, InsufficientPrivilege, LockNotAvailable, QueryCanceled
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import admins, db

logger = logging.getLogger(__name__)

CONFIRM_PHRASE = "ELIMINA"

# Not `user_id`, on purpose: the discovery below must never pick the audit table up.
SCHEMA = """
CREATE TABLE IF NOT EXISTS account_deletion_audit (
    id               BIGSERIAL PRIMARY KEY,
    deleted_user_id  TEXT NOT NULL,
    was_admin        BOOLEAN NOT NULL DEFAULT FALSE,
    rows_deleted     JSONB NOT NULL DEFAULT '{}'::jsonb,
    deleted_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS account_write_guard (
    account_id TEXT PRIMARY KEY,
    deleted   BOOLEAN NOT NULL DEFAULT FALSE
);
"""

_WRITE_GUARD = """
CREATE OR REPLACE FUNCTION passo_guard_account_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, {}, pg_temp AS $guard$
DECLARE retired BOOLEAN;
BEGIN
    IF NEW.user_id IS NULL THEN
        RETURN NEW;
    END IF;
    -- Never wait behind a deletion that may need the row this UPDATE already locked.
    IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('passo-account:' || NEW.user_id, 0)) THEN
        RAISE EXCEPTION 'Eliminazione account in corso' USING ERRCODE = 'PX002';
    END IF;
    INSERT INTO account_write_guard (account_id) VALUES (NEW.user_id) ON CONFLICT DO NOTHING;
    -- A locking read fails on an obsolete REPEATABLE READ snapshot as well.
    SELECT deleted INTO retired FROM account_write_guard WHERE account_id = NEW.user_id FOR SHARE;
    IF retired IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'Account eliminato' USING ERRCODE = 'PX001';
    END IF;
    RETURN NEW;
END
$guard$;
"""

USER_TABLES_SQL = """
SELECT c.table_name
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema = current_schema() AND c.column_name = 'user_id' AND t.table_type = 'BASE TABLE'
ORDER BY c.table_name
"""

# Explicit projections keep added columns private until reviewed for export.
# Each entry contains the ordering key followed by the exported columns.
_EXPORT_TABLES = {
    "user_training_plan": ("id", "id name sports is_active goal skeleton yaml_text filename imported_at created_at updated_at"),
    "plan_renewal": ("plan_id", "plan_id status config covered_until attempts last_error updated_at"),
    "plan_session": ("id", "id date position sport title description steps origin locked plan_id created_at updated_at "
                    "priority min_duration_minutes short_variant is_short_active pool_length_m"),
    "program_draft": ("id", "id revision status data created_at updated_at"),
    "planning_constraints": ("user_id", "revision data updated_at"),
    "training_goal": ("id", "id revision data created_at updated_at"),
    "training_goal_version": ("goal_id revision", "goal_id revision data recorded_at"),
    "training_goal_evaluation": ("id", "id goal_id goal_revision data evaluated_at"),
    "program_goal": ("plan_id goal_id", "plan_id goal_id is_primary"),
    "move_decision": ("created_at session_id new_date choice warnings", "session_id new_date choice warnings created_at"),
    "plan_adaptation": ("id", "id created_at day status events changes conflicts ops undo source"),
    "athlete_data": ("user_id", "birth_year height_cm weight_kg sex experience runs_per_week injuries weekly_minutes "
                     "recent_distance_km recent_seconds recent_date created_at updated_at"),
    "athlete_profile": ("user_id", "reached_level reached_at adaptation_mode updated_at"),
    "user_settings": ("user_id", "settings updated_at"),
    "activity": ("source activity_id", "source activity_id day sport title distance_km duration_min avg_hr max_hr "
                 "avg_cadence avg_power elevation_gain summary start_time external_id duplicate_of fetched_at "
                 "calories calories_source hr_source"),
    "activity_stream": ("source activity_id", "source activity_id samples header blob fetched_at"),
    "wellness_day": ("day", "day readiness_score readiness_level sleep_total_min sleep_deep_min sleep_light_min "
                     "sleep_rem_min sleep_awake_min sleep_score hrv_ms resting_hr stress_avg body_battery steps "
                     "weight_kg vo2max acute_load acwr fetched_at"),
    "checkin": ("date", "date effort body pain_area created_at updated_at"),
    "food_entry": ("id", "id date logged_at source description kcal carb_g protein_g fat_g confidence corrected thumbnail portion"),
    "food_confirmation": ("request_id", "request_id entry_id"),
    "user_plan": ("user_id", "yaml_text sessions filename imported_at updated_at goal skeleton"),
    "user_goal": ("user_id", "goal updated_at"),
    "interaction_events": ("id", "id session_id event_type target path occurred_at received_at metadata viewport app_version"),
    "interaction_sessions": ("session_id", "session_id started_at ended_at standalone event_count"),
    "agent_runs": ("id", "id agent trigger status started_at finished_at steps llm_calls cost_usd output"),
    "agent_proposals": ("id", "id agent run_id category title problem evidence severity confidence proposal impact "
                        "effort status created_at decided_at decision_note"),
    "agent_memory": ("agent fingerprint", "agent kind note created_at"),
    "agent_settings": ("id", "id enabled daily_budget_usd monthly_budget_usd updated_at"),
    "ai_credit_use": ("id", "id kind status created_at charged_at"),
    "garmin_link": ("session_id", "session_id workout_id scheduled_id garmin_date status attempts updated_at"),
    "garmin_move": ("scheduled_id", "scheduled_id workout_id garmin_date move_date move_scheduled_id updated_at"),
    "plan_sync_job": ("id", "id status cancel_requested items failure_category created_at updated_at"),
    "mcp_token": ("id", "id label scopes created_at expires_at last_used_at revoked_at"),
    # Not the endpoint (it is enough to push to the device) nor the subscription keys.
    "push_subscription": ("created_at id", "id label created_at last_success_at"),
    "notification_log": ("created_at kind ref", "kind ref status created_at"),
}

_PRIVATE_KEY = re.compile(
    r"token|password|passwd|passphrase|secret|credential|fingerprint|hash|authorization|cookie|"
    r"apikey|privatekey|encryptionkey|oauth|csrf|^state$|^codeverifier$|^leaseuntil$|^traceback$",
    re.IGNORECASE,
)
def _export_value(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: _export_value(item)
            for key, item in value.items()
            if not _PRIVATE_KEY.search(re.sub(r"[^a-zA-Z0-9]", "", key))
        }
    if isinstance(value, (list, tuple)):
        return [_export_value(item) for item in value]
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return base64.b64encode(value).decode("ascii")
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


def export_snapshot(user_id: str, email: str | None) -> dict[str, Any]:
    """Read the application's user-owned data from a single PostgreSQL snapshot."""
    data: dict[str, Any] = {}
    with db.connect() as conn, conn.transaction():
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        conn.execute("SET LOCAL TIME ZONE 'UTC'")
        exported_at = conn.execute("SELECT transaction_timestamp()").fetchone()[0]
        owned_tables = {row[0] for row in conn.execute(USER_TABLES_SQL).fetchall()}
        with conn.cursor(row_factory=dict_row) as cur:
            for table, (order, fields) in _EXPORT_TABLES.items():
                data[table] = []
                if table not in owned_tables:
                    continue
                projection = sql.SQL(", ").join(map(sql.Identifier, fields.split()))
                ordering = sql.SQL(", ").join(map(sql.Identifier, order.split()))
                cur.execute(
                    sql.SQL("SELECT {} FROM {} WHERE user_id = %s ORDER BY {}").format(
                        projection, sql.Identifier(table), ordering,
                    ),
                    [user_id],
                )
                data[table] = [_export_value(row) for row in cur]
        connections = {}
        for provider in ("garmin", "strava"):
            table = f"{provider}_credentials"
            connected = table in owned_tables and conn.execute(
                sql.SQL("SELECT EXISTS (SELECT 1 FROM {} WHERE user_id = %s AND needs_reconnect IS NOT TRUE)")
                .format(sql.Identifier(table)), [user_id],
            ).fetchone()[0]
            connections[provider] = {"connected": connected}
        data["connections"] = connections
    return {
        "schema_version": 1,
        "exported_at": exported_at,
        "profile": {"user_id": user_id, "email": email},
        "data": data,
    }


# Keep the existing credit ledger retention policy for account deletion.
KEEP_TABLES = frozenset({"ai_credit_use"})

# Serialises concurrent deletions so the last-admin guard cannot be passed by two admins at once.
DELETE_LOCK_KEY = 7_203_001
DELETE_LOCK_WAIT_SECONDS = 3
ACCOUNT_DELETED_SQLSTATE = "PX001"
ACCOUNT_DELETING_SQLSTATE = "PX002"


class AccountDeleted(Exception):
    pass


def is_deleted(user_id: str) -> bool:
    with db.connect() as conn:
        return bool(conn.execute(
            "SELECT deleted FROM account_write_guard WHERE account_id = %s", [user_id],
        ).fetchone() == (True,))


def _busy() -> DeletionRefused:
    return DeletionRefused("account_busy", "Ci sono operazioni in corso. Riprova tra poco.", 409)



class DeletionRefused(Exception):
    def __init__(self, code: str, message: str, status: int) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def _guarded_tables(conn) -> set[str]:
    rows = conn.execute(
        """SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
           WHERE c.relnamespace = current_schema()::regnamespace
             AND t.tgname = 'passo_guard_account_write' AND t.tgenabled IN ('O', 'A')
             AND t.tgtype = 23 AND t.tgfoid = 'passo_guard_account_write()'::regprocedure
             AND t.tgnargs = 0 AND t.tgattr = ''::int2vector AND t.tgqual IS NULL""",
    ).fetchall()
    return {table for (table,) in rows}


def ensure_schema() -> None:
    def ddl(conn):
        conn.execute(SCHEMA)
        admins.restrict_api_tables(conn, "account_deletion_audit", "account_write_guard")
        schema = conn.execute("SELECT current_schema()").fetchone()[0]
        conn.execute(sql.SQL(_WRITE_GUARD).format(sql.Identifier(schema)))
        for (table,) in conn.execute(USER_TABLES_SQL).fetchall():
            try:
                with conn.transaction():
                    db.ensure_trigger(conn, table, "passo_guard_account_write", "passo_guard_account_write",
                                      timing="BEFORE", events="INSERT OR UPDATE", level="ROW", trigger_type=23)
            except InsufficientPrivilege:
                logger.warning("Account deletion guard could not be installed on %s", table)

    db.schema_step("account-schema", ddl)


def _other_admins(user_id: str, email: str | None) -> int:
    others = sum(not is_deleted(other) for other in admins.bootstrap_ids() - {user_id})
    for row in admins.list_admins():
        if not email or row["email"] != email:
            others += 1
    return others


def check_allowed(user_id: str, email: str | None, confirm: str) -> bool:
    """Raises `DeletionRefused` when the deletion must not happen; returns whether the
    user is an admin (recorded in the audit)."""
    if confirm != CONFIRM_PHRASE:
        raise DeletionRefused("conferma_errata", f"Scrivi {CONFIRM_PHRASE} per confermare.", 422)
    email = email.strip().lower() if email else None
    is_admin = admins.is_admin(user_id, email)
    if is_admin and _other_admins(user_id, email) == 0:
        raise DeletionRefused(
            "ultimo_admin",
            "Sei l'unico amministratore: aggiungi un altro amministratore prima di eliminare l'account.",
            409,
        )
    return is_admin


def _delete_auth_identity(cur, user_id: str) -> None:
    try:
        identity = UUID(user_id)
    except ValueError:
        return  # Local development identities aren't registered with Supabase.
    unavailable = DeletionRefused(
        "account_identity_unavailable", "Eliminazione dell’identità temporaneamente indisponibile.", 503
    )
    try:
        cur.execute("SELECT to_regclass('auth.users')")
        if cur.fetchone()[0] is not None:
            cur.execute("SELECT row_security_active('auth.users')")
            if cur.fetchone()[0]:
                raise unavailable
            cur.execute("DELETE FROM auth.users WHERE id = %s", [identity])
        elif os.getenv("SUPABASE_URL"):
            raise unavailable
    except (InsufficientPrivilege, ForeignKeyViolation) as exc:
        # Application deletion, audit and auth deletion commit together.
        raise unavailable from exc


def delete_rows(
    user_id: str, *, email: str | None, was_admin: bool, recheck: Callable[[], None] | None = None
) -> dict[str, int]:
    """Every user-owned row, the admin row for this email, and the audit line -- one
    transaction. Returns rows deleted per table (tables with none are left out)."""
    deleted: dict[str, int] = {}
    with db.connect() as conn, conn.transaction(), conn.cursor() as cur:
        cur.execute("SET LOCAL lock_timeout = '3s'")
        cur.execute("SET LOCAL statement_timeout = '10s'")
        cur.execute("SELECT pg_advisory_xact_lock(%s)", [DELETE_LOCK_KEY])
        for lock in (f"passo-history:{user_id}", f"passo-account:{user_id}"):
            cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [lock])
        if recheck is not None:
            recheck()
        cur.execute(USER_TABLES_SQL)
        tables = {table for (table,) in cur.fetchall()}
        if tables - _guarded_tables(conn):
            raise DeletionRefused("account_deletion_unavailable", "Eliminazione temporaneamente indisponibile.", 503)
        cur.execute("SELECT deleted FROM account_write_guard WHERE account_id = %s", [user_id])
        if cur.fetchone() == (True,):
            return deleted  # Idempotent retry: the existing audit already records the deletion.
        # Planning deletes update their revision row through a trigger. Remove it last.
        cur.execute("SET CONSTRAINTS ALL DEFERRED")
        for table in sorted(tables - KEEP_TABLES, key=lambda name: (name == "planning_context_revision", name)):
            cur.execute(sql.SQL("DELETE FROM {} WHERE user_id = %s").format(sql.Identifier(table)), [user_id])
            if cur.rowcount:
                deleted[table] = cur.rowcount
        if was_admin and email:
            cur.execute("DELETE FROM app_admins WHERE email = %s", [email.lower()])
            if cur.rowcount:
                deleted["app_admins"] = cur.rowcount
        _delete_auth_identity(cur, user_id)
        cur.execute(
            """INSERT INTO account_write_guard (account_id, deleted) VALUES (%s, TRUE)
               ON CONFLICT (account_id) DO UPDATE SET deleted = TRUE""",
            [user_id],
        )
        cur.execute(
            "INSERT INTO account_deletion_audit (deleted_user_id, was_admin, rows_deleted) VALUES (%s, %s, %s)",
            [user_id, was_admin, Jsonb(deleted)],
        )
    return deleted


def delete_account(user_id: str, email: str | None, confirm: str) -> dict[str, Any]:
    was_admin = check_allowed(user_id, email, confirm)
    email = email.strip().lower() if email else None
    from . import garmin_push
    from .api.jobs import job_store

    job_store.cancel_user(user_id)
    deadline = monotonic() + DELETE_LOCK_WAIT_SECONDS
    try:
        while True:
            with garmin_push.sync_lock(user_id) as acquired:
                if acquired:
                    deleted = delete_rows(
                        user_id, email=email, was_admin=was_admin,
                        recheck=lambda: check_allowed(user_id, email, confirm),
                    )
                    break
            if monotonic() >= deadline:
                raise _busy()
            sleep(0.05)
    except (LockNotAvailable, QueryCanceled, DeadlockDetected) as exc:
        raise _busy() from exc
    # The audit line in the log too: the table survives a restore of the data, the log
    # survives a restore of the table.
    logger.warning(
        "account deleted: user=%s admin=%s rows=%s", user_id, was_admin, sum(deleted.values())
    )
    return {"deleted": True, "rows_deleted": sum(deleted.values()), "tables": sorted(deleted)}
