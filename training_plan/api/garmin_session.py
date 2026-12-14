"""Per-user Garmin session, materialized from Postgres for the life of one call.

Replaces the old process-wide singleton (one shared `GarminSync`, adopted on connect,
reused by every request) now that the backend serves more than one person: a session
belongs to whoever authenticated it, not to the process. `garmin_sync.py` itself is
unchanged -- this module only decides *where* its tokenstore lives at rest, via
`user_tokenstore.materialized_garmin_tokenstore`.

There is no "retry with a fresh login" healing here, unlike the old single-account
design: a per-user session has no server-held email/password to fall back to (only a
`/garmin/connect` request carries those, from the browser, once, and this process never
sees them again). A session that turns out to be stale surfaces as `GarminSyncError` --
the same error the frontend already turns into "reconnect from Settings."
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from typing import TypeVar

from ..garmin_sync import GarminMfaRequiredError, GarminSync, GarminSyncError
from .user_tokenstore import materialized_garmin_tokenstore

logger = logging.getLogger(__name__)

T = TypeVar("T")

MFA_PENDING_TTL_SECONDS = 10 * 60
_pending_mfa: dict[str, tuple[float, dict]] = {}
_pending_mfa_lock = threading.Lock()


def connect(user_id: str, email: str, password: str, prompt_mfa: Callable[[], str] | None = None) -> str:
    """Log in with real credentials and persist the resulting session for `user_id`.

    The browser sends `email`/`password` for this one request and this process never
    stores them anywhere -- only the tokenstore `login()` produces gets persisted, by
    `materialized_garmin_tokenstore` on the way out of the `with` block.
    Returns `"mfa_required"` when Garmin asks for an interactive verification code,
    or `"connected"` once the session tokens are saved.
    """
    with materialized_garmin_tokenstore(user_id) as tmp_dir:
        sync = GarminSync(
            email=email,
            password=password,
            tokenstore=str(tmp_dir),
            prompt_mfa=prompt_mfa,
            return_on_mfa=(prompt_mfa is None),
        )
        try:
            sync.login()  # raises GarminSyncError/GarminRateLimitError/GarminMfaRequiredError
        except GarminMfaRequiredError as exc:
            with _pending_mfa_lock:
                _pending_mfa[user_id] = (time.monotonic() + MFA_PENDING_TTL_SECONDS, exc.client_state)
            return "mfa_required"

    with _pending_mfa_lock:
        _pending_mfa.pop(user_id, None)
    return "connected"


def complete_mfa(user_id: str, mfa_code: str) -> None:
    """Complete a pending MFA login for `user_id` and persist the resulting session."""
    with _pending_mfa_lock:
        entry = _pending_mfa.get(user_id)
        if entry is None:
            raise GarminSyncError("Sessione di verifica scaduta. Inserisci di nuovo email e password.")
        expires_at, client_state = entry
        if time.monotonic() > expires_at:
            _pending_mfa.pop(user_id, None)
            raise GarminSyncError("Sessione di verifica scaduta. Inserisci di nuovo email e password.")

    with materialized_garmin_tokenstore(user_id) as tmp_dir:
        sync = GarminSync(tokenstore=str(tmp_dir))
        sync.resume_login(client_state, mfa_code)

    with _pending_mfa_lock:
        _pending_mfa.pop(user_id, None)


def forget(user_id: str) -> None:
    """Drop any in-process state for this user (a pending MFA login). Used on account
    deletion, after the stored tokens are already gone."""
    with _pending_mfa_lock:
        _pending_mfa.pop(user_id, None)


def disconnect(user_id: str) -> None:
    with _pending_mfa_lock:
        _pending_mfa.pop(user_id, None)
    with materialized_garmin_tokenstore(user_id) as tmp_dir:
        GarminSync(tokenstore=str(tmp_dir)).disconnect()


def status(user_id: str) -> dict:
    """Cached-session/cooldown state, no network call -- see `GarminSync.connection_status`."""
    with materialized_garmin_tokenstore(user_id) as tmp_dir:
        return GarminSync(tokenstore=str(tmp_dir)).connection_status()


def run(user_id: str, work: Callable[[GarminSync], T]) -> T:
    """Run `work` against `user_id`'s Garmin session, materialized from Postgres.

    On a `GarminSyncError` (not a rate limit), the stale tokenstore is dropped so the
    next status check correctly reports "not connected" instead of a zombie session
    that would only ever fail the same way again.
    """
    with materialized_garmin_tokenstore(user_id) as tmp_dir:
        sync = GarminSync(tokenstore=str(tmp_dir))
        sync.login()  # cheap: cached tokens only, raises if there are none
        try:
            return work(sync)
        except GarminSyncError:
            logger.info("Garmin session for user looked stale; dropping the cached tokenstore")
            sync.disconnect()
            raise
