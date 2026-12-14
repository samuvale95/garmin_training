"""Deleting an account: every row the user owns, their Garmin/Strava credentials, and an
audit line that says it happened.

Which tables: every base table in the app's schema with a `user_id` column, discovered at
delete time rather than listed here. A list would be one more place to remember when a
table is added, and the failure mode of forgetting is data kept after the user asked for
it to be gone. The credentials (`garmin_credentials`, `strava_credentials`) are such
tables, so the tokens go with everything else, in the same transaction: either all of it
is gone or none of it is.

What is *not* touched: the Supabase auth user (the backend holds no service key -- the
client signs out, and a later sign-in starts from an empty account), workouts already
pushed to the Garmin calendar, and the global admin/agent tables (no `user_id`).

Guards: the phrase `ELIMINA` must be sent, the user id only ever comes from the verified
token (there is no parameter naming whom to delete), and the last remaining admin cannot
delete themselves -- that would leave nobody able to open the admin pages.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

from psycopg import sql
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
"""

USER_TABLES_SQL = """
SELECT c.table_name
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema = current_schema() AND c.column_name = 'user_id' AND t.table_type = 'BASE TABLE'
ORDER BY c.table_name
"""


# Kept on purpose: the Supabase auth user survives deletion, so the same user id can sign in
# again; wiping the AI credit ledger would hand back a full quota.
KEEP_TABLES = frozenset({"ai_credit_use"})

# Serialises concurrent deletions so the last-admin guard cannot be passed by two admins at once.
DELETE_LOCK_KEY = 7_203_001


class DeletionRefused(Exception):
    def __init__(self, code: str, message: str, status: int) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def ensure_schema() -> None:
    with db.connect() as conn:
        conn.execute(SCHEMA)


def _other_admins(user_id: str, email: str | None) -> int:
    others = len(admins.bootstrap_ids() - {user_id})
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


def delete_rows(
    user_id: str, *, email: str | None, was_admin: bool, recheck: Callable[[], None] | None = None
) -> dict[str, int]:
    """Every user-owned row, the admin row for this email, and the audit line -- one
    transaction. Returns rows deleted per table (tables with none are left out)."""
    deleted: dict[str, int] = {}
    with db.connect() as conn, conn.transaction(), conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(%s)", [DELETE_LOCK_KEY])
        # Re-check under the lock: the check in `delete_account` ran before it.
        if recheck is not None:
            recheck()
        # Tables are deleted alphabetically; DEFERRED makes any DEFERRABLE foreign key between
        # user tables wait for commit. Non-deferrable FKs are unaffected (Postgres ignores
        # the statement for them), so a future FK must be declared DEFERRABLE or ON DELETE CASCADE.
        cur.execute("SET CONSTRAINTS ALL DEFERRED")
        cur.execute(USER_TABLES_SQL)
        for (table,) in cur.fetchall():
            if table in KEEP_TABLES:
                continue
            cur.execute(sql.SQL("DELETE FROM {} WHERE user_id = %s").format(sql.Identifier(table)), [user_id])
            if cur.rowcount:
                deleted[table] = cur.rowcount
        if was_admin and email:
            cur.execute("DELETE FROM app_admins WHERE email = %s", [email.lower()])
            if cur.rowcount:
                deleted["app_admins"] = cur.rowcount
        cur.execute(
            "INSERT INTO account_deletion_audit (deleted_user_id, was_admin, rows_deleted) VALUES (%s, %s, %s)",
            [user_id, was_admin, Jsonb(deleted)],
        )
    return deleted


def delete_account(user_id: str, email: str | None, confirm: str) -> dict[str, Any]:
    was_admin = check_allowed(user_id, email, confirm)
    email = email.strip().lower() if email else None
    deleted = delete_rows(
        user_id, email=email, was_admin=was_admin,
        recheck=lambda: check_allowed(user_id, email, confirm),
    )
    # The audit line in the log too: the table survives a restore of the data, the log
    # survives a restore of the table.
    logger.warning(
        "account deleted: user=%s admin=%s rows=%s", user_id, was_admin, sum(deleted.values())
    )
    return {"deleted": True, "rows_deleted": sum(deleted.values()), "tables": sorted(deleted)}
