"""Per-user Garmin sessions and login cooldown for the HTTP API.

The tokenstore is materialized from Postgres for each call. The API uses the user's
password only during an explicit login. A confirmed provider refusal marks the saved
session for reconnection.
"""

from __future__ import annotations

import hashlib
import tempfile
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar

from ..garmin_sync import (
    RATE_LIMIT_COOLDOWN_SECONDS,
    GarminMfaRequiredError,
    GarminRateLimitError,
    GarminSync,
    GarminSyncError,
    provider_http_status,
)
from .user_tokenstore import (
    GarminCredentialsUnavailable,
    GarminReconnectRequired,
    delete_garmin_credentials,
    materialized_garmin_tokenstore,
)

T = TypeVar("T")

MFA_PENDING_TTL_SECONDS = 10 * 60
_pending_mfa: dict[str, tuple[float, dict]] = {}
_pending_mfa_lock = threading.Lock()
_login_states = tempfile.TemporaryDirectory(prefix="passo-garmin-login-")


def _login_state(user_id: str) -> Path:
    return Path(_login_states.name) / hashlib.sha256(user_id.encode()).hexdigest()


class GarminRequestFailed(GarminSyncError):
    def __init__(self, status: int, category: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.category = category


def connect(user_id: str, email: str, password: str, prompt_mfa: Callable[[], str] | None = None) -> str:
    """Log in with real credentials and persist the resulting session for `user_id`.

    The browser sends `email`/`password` for this one request and this process never
    stores them anywhere -- only the tokenstore `login()` produces gets persisted, by
    `materialized_garmin_tokenstore` on the way out of the `with` block.
    Returns `"mfa_required"` when Garmin asks for an interactive verification code,
    or `"connected"` once the session tokens are saved.
    """
    with materialized_garmin_tokenstore(user_id, replace=True) as tmp_dir:
        sync = GarminSync(
            email=email,
            password=password,
            tokenstore=str(tmp_dir),
            state_path=str(_login_state(user_id)),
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

    with materialized_garmin_tokenstore(user_id, replace=True) as tmp_dir:
        sync = GarminSync(tokenstore=str(tmp_dir), state_path=str(_login_state(user_id)))
        sync.resume_login(client_state, mfa_code)

    with _pending_mfa_lock:
        _pending_mfa.pop(user_id, None)


def forget(user_id: str) -> None:
    """Drop pending MFA and login cooldown after account deletion."""
    with _pending_mfa_lock:
        _pending_mfa.pop(user_id, None)
    _login_state(user_id).unlink(missing_ok=True)


def disconnect(user_id: str) -> None:
    delete_garmin_credentials(user_id)
    with _pending_mfa_lock:
        _pending_mfa.pop(user_id, None)


def status(user_id: str) -> dict:
    """Cached-session/cooldown state, no network call -- see `GarminSync.connection_status`."""
    try:
        with materialized_garmin_tokenstore(user_id) as tmp_dir:
            sync = GarminSync(tokenstore=str(tmp_dir), state_path=str(_login_state(user_id)))
            return {**sync.connection_status(), "needs_reconnect": False}
    except (GarminCredentialsUnavailable, GarminReconnectRequired) as exc:
        reconnect = isinstance(exc, GarminReconnectRequired)
        return {
            "connected": False,
            "cooldown_active": False,
            "retry_after_seconds": 0,
            "reason": "auth_failed" if reconnect else "integration_unavailable",
            "session_expires_in_days": None,
            "needs_reconnect": reconnect,
        }


def run(user_id: str, work: Callable[[GarminSync], T]) -> T:
    """Run against the saved session and record only a confirmed provider refusal."""
    with materialized_garmin_tokenstore(user_id) as tmp_dir:
        sync = GarminSync(tokenstore=str(tmp_dir), state_path=str(_login_state(user_id)))
        try:
            connection = sync.connection_status()
            if not connection["connected"]:
                if connection.get("reason") == "rate_limited":
                    raise GarminRateLimitError("Garmin ha chiesto di riprovare più tardi",
                                               connection.get("retry_after_seconds"))
                raise GarminReconnectRequired()
            sync.login()
            return work(sync)
        except GarminRateLimitError:
            raise
        except Exception as exc:
            status = provider_http_status(exc)
            if status == 401:
                raise GarminReconnectRequired() from exc
            if status == 404:
                raise GarminRequestFailed(404, "not_found", "Risorsa Garmin non trovata") from exc
            if status == 429:
                raise GarminRateLimitError("Garmin ha chiesto di riprovare più tardi",
                                           RATE_LIMIT_COOLDOWN_SECONDS) from exc
            if status is not None and status >= 500:
                raise GarminRequestFailed(503, "integration_unavailable", "Garmin non disponibile") from exc
            raise
