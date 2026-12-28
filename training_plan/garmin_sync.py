from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import re
import shutil
import socket
import time
from collections.abc import Callable, Mapping, Set
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from datetime import date as date_type
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests
from garminconnect import (
    Garmin,
    GarminConnectAuthenticationError,
    GarminConnectConnectionError,
    GarminConnectTooManyRequestsError,
)
from urllib3.exceptions import NewConnectionError

from . import exercises
from .models import (
    CONDITION_TYPE_PAYLOAD,
    ITERATIONS_CONDITION_PAYLOAD,
    LAP_BUTTON_CONDITION_PAYLOAD,
    MAX_REPETITIONS,
    MIN_REPETITIONS,
    NO_TARGET_PAYLOAD,
    PACE_TARGET_PAYLOAD,
    REPEAT_STEP_TYPE_PAYLOAD,
    SPORT_TYPE_PAYLOAD,
    STEP_TYPE_PAYLOAD,
    PaceTarget,
    RepeatBlock,
    SessionStep,
    Step,
    TrainingSession,
    flatten_steps,
    sport_from_garmin_key,
    CADENCE_TARGET_PAYLOAD,
    DEFAULT_POOL_LENGTH_M,
    HEART_RATE_TARGET_PAYLOAD,
    POOL_LENGTH_UNIT_PAYLOAD,
    POWER_TARGET_PAYLOAD,
    SWIM_EQUIPMENT,
    SWIM_STROKES,
    TargetRange,
)

logger = logging.getLogger(__name__)

DEFAULT_TOKENSTORE_PATH = str(Path.home() / ".garmin_training_tokens")
DEFAULT_LOGIN_STATE_PATH = str(Path.home() / ".garmin_training_login_state.json")

# A single login() call fans out into a chain of up to 5 strategies inside
# `garminconnect`, several of which make more than one HTTP request. Failed logins
# are therefore expensive against Garmin's IP-based rate limiter, so a failure here
# puts the CLI into a local cooldown instead of letting the user hammer retries.
RATE_LIMIT_COOLDOWN_SECONDS = 15 * 60

# How many samples an activity detail may come back with. Garmin records about one a
# second, so this is roughly two hours forty-five of activity at full resolution; longer
# ones come back thinned. Every reader weights samples by the gap in `time`, so a
# thinned stream still gives the right time in each zone.
ACTIVITY_DETAIL_MAX_SAMPLES = 10_000
AUTH_FAILURE_COOLDOWN_SECONDS = [0, 60, 5 * 60, 15 * 60]

# How far ahead the calendar is kept in sync, and so looked at before a library workout
# is deleted.
WINDOW_DAYS = 28

# Independent read-only calls are issued concurrently, a few at a time. Writes are
# never parallelized (see sync_all/replace_all): they must stay ordered and, on
# cancellation, must have applied a prefix of the plan rather than an arbitrary subset.
MAX_PARALLEL_READS = 6

OCCUPIED_DAY = "L’allenamento è già in calendario quel giorno. Per lasciarne uno solo, elimina l’altro."

# `garminconnect` builds a throwaway `requests.Session` for every single API call
# (its `Client._fresh_api_session`), so each call pays a fresh TLS handshake even
# though the session it creates asks for a 20-connection pool that then dies unused.
# Sharing one *adapter* (which owns the urllib3 connection pool, and is thread-safe)
# across those per-call sessions keeps the library's own semantics -- a clean cookie
# jar per call -- while letting connections survive between calls.
_SHARED_HTTPS_ADAPTER = requests.adapters.HTTPAdapter(pool_connections=20, pool_maxsize=20)


def _pooled_api_session() -> requests.Session:
    session = requests.Session()
    session.mount("https://", _SHARED_HTTPS_ADAPTER)
    return session


def _enable_connection_reuse(client: Garmin) -> None:
    """Point the client's per-call session factory at the shared pool above.

    Defensive on purpose: this reaches into a `garminconnect` internal, so if a future
    version renames or drops `_fresh_api_session` we silently keep the (slower, but
    correct) stock behavior instead of breaking every Garmin call.
    """
    inner = getattr(client, "client", None)
    if inner is None or not hasattr(inner, "_fresh_api_session"):
        logger.debug("garminconnect has no _fresh_api_session hook; skipping connection reuse")
        return
    inner._fresh_api_session = _pooled_api_session  # type: ignore[method-assign]


class GarminSyncError(Exception):
    """Raised when authentication or a Garmin Connect API call fails."""


class GarminMissingCredentials(GarminSyncError):
    """No saved session or credentials were available for login."""


class GarminMutationError(GarminSyncError):
    """A failed preflight. No workout writes have been attempted."""

    def __init__(self, status: int, category: str, message: str, *, workouts: list[ScheduledWorkout] | None = None):
        super().__init__(message)
        self.status = status
        self.category = category
        self.workouts = workouts


class GarminRateLimitError(GarminSyncError):
    """Raised when Garmin rate-limited the login, or a local cooldown is still active.

    Carries how long the caller should wait, so the API layer can put a real number in
    `ErrorResponse.retry_after_seconds` instead of leaving the field the frontend
    already reads (`apiClient.ts`) permanently null.
    """

    def __init__(self, message: str, retry_after_seconds: int | None = None):
        super().__init__(message)
        self.retry_after_seconds = retry_after_seconds


class GarminMfaRequiredError(GarminSyncError):
    """Raised when Garmin Connect requires an interactive MFA code to finish login."""

    def __init__(self, message: str, client_state: dict):
        super().__init__(message)
        self.client_state = client_state


def provider_http_status(exc: BaseException | None) -> int | None:
    """Keep structured failures ahead of a library authentication wrapper."""
    unavailable = auth_failed = False
    pending = [exc]
    seen = set()
    while pending:
        error = pending.pop()
        if not isinstance(error, BaseException) or id(error) in seen:
            continue
        seen.add(id(error))
        if isinstance(error, (GarminRateLimitError, GarminConnectTooManyRequestsError)):
            return 429
        if isinstance(error, (TimeoutError, requests.exceptions.Timeout, requests.exceptions.ConnectionError)):
            return 503
        for value in (getattr(getattr(error, "response", None), "status_code", None),
                      getattr(error, "status_code", None)):
            if isinstance(value, int):
                return value
        if isinstance(error, GarminConnectAuthenticationError):
            # garminconnect's DI refresh discards the response and keeps only its HTTP status.
            prefix = "DI token refresh failed: "
            if str(error).startswith(prefix):
                status = str(error)[len(prefix):]
                if status in ("400", "401", "403"):
                    return 401
                if status.isdecimal():
                    return int(status)
            auth_failed = True
        unavailable |= isinstance(error, GarminConnectConnectionError)
        pending.extend((error.__context__ if not error.__suppress_context__ else None,
                        getattr(error, "error", None), error.__cause__))
    if auth_failed:
        return 401
    return 503 if unavailable else None


def _never_connected(exc: BaseException) -> bool:
    """The connection was never opened: the request cannot have left."""
    pending, seen = [exc], set()
    while pending:
        error = pending.pop()
        if not isinstance(error, BaseException) or id(error) in seen:
            continue
        seen.add(id(error))
        if isinstance(error, (requests.exceptions.ConnectTimeout, NewConnectionError, ConnectionRefusedError,
                              socket.gaierror)):
            return True
        pending.extend((error.__cause__, None if error.__suppress_context__ else error.__context__,
                        getattr(error, "reason", None), *error.args))
    return False


def certainly_not_sent(exc: Exception) -> bool:
    """Whether a failed write certainly changed nothing: the connection never opened, or Garmin
    refused it (4xx, 401 and 429 included). After a timeout, a connection dropped once the request
    was out, or a 5xx, the outcome is unknown."""
    if _never_connected(exc):
        return True
    status = provider_http_status(exc)
    return status is not None and 400 <= status < 500 and status != 408  # 408 is a timeout


def read_remote_workout(sync: GarminSync, workout_id: int) -> dict | None:
    """Only a provider 404 establishes absence."""
    try:
        remote = sync.workout_json(workout_id)
    except Exception as exc:
        if provider_http_status(exc) == 404:
            return None
        raise
    if not isinstance(remote, dict) or not remote or str(remote.get("workoutId", workout_id)) != str(workout_id):
        raise ValueError("Invalid Garmin workout response")
    return remote


def _today() -> date_type:
    from .programs import _today as local_today
    return local_today()


@dataclass
class SyncResult:
    session: TrainingSession
    success: bool
    error: str | None = None


@dataclass
class ScheduledWorkout:
    scheduled_workout_id: int
    workout_id: int
    date: date_type
    sport: str
    title: str


@dataclass
class _VerifiedCalendarChange:
    source: ScheduledWorkout | None
    destination: ScheduledWorkout | None
    definition: dict | None


def passo_marker(token: str) -> str:
    return f"[Passo:{token}]"


def has_passo_marker(remote: dict, token: str | None) -> bool:
    return bool(token and str(remote.get("description") or "").splitlines()[:1] == [passo_marker(token)])


def marker_token(remote: dict) -> str | None:
    """The token of the Passo marker a workout carries, if any."""
    found = re.match(r"\[Passo:([^\]\n]+)\](?=\r?\n|$)", str(remote.get("description") or ""))
    return found.group(1) if found else None


@dataclass
class CompletedActivity:
    """An actually-completed Garmin activity (distinct from `ScheduledWorkout`,
    which is a planned/scheduled calendar entry, possibly never done)."""

    activity_id: int
    date: date_type
    sport: str
    title: str
    distance_km: float | None
    duration_min: float | None
    # Everything below is what the stored history needs and the calendar screens do not;
    # defaulted so the calendar-side constructors stay as they are.
    start_time: datetime | None = None
    avg_hr: int | None = None
    max_hr: int | None = None
    avg_cadence: float | None = None
    avg_power: float | None = None
    elevation_gain: float | None = None
    # What the watch measured for the activity, from heart rate; None when not reported.
    calories: float | None = None
    # The library workout the watch ran it from, when Garmin says so.
    workout_id: int | None = None


@dataclass
class DeleteResult:
    workout: ScheduledWorkout
    success: bool
    error: str | None = None


@dataclass
class RescheduleResult:
    workout: ScheduledWorkout
    success: bool
    error: str | None = None


@dataclass
class ChangedSession:
    """A session present on both sides whose contents no longer match."""

    session: TrainingSession
    workout: ScheduledWorkout
    local_hash: str
    remote_hash: str


@dataclass
class PlanDiff:
    """What a training-plan file adds, already has, and lacks versus the calendar."""

    to_create: list[TrainingSession]
    already_present: list[TrainingSession]
    extra_on_garmin: list[ScheduledWorkout]
    changed: list[ChangedSession] = field(default_factory=list)
    content_checked: bool = False
    to_remove: list[ScheduledWorkout] = field(default_factory=list)


def session_key(entry_date: date_type, title: str) -> tuple[date_type, str]:
    """Identity of a scheduled session: its date plus its whitespace/case-normalized title."""
    return entry_date, " ".join(str(title).split()).casefold()


def workout_fingerprint(workout: dict) -> str:
    """Content hash of a Garmin workout, ignoring identity and presentation fields.

    Both sides of a comparison are Garmin-shaped payloads (the one we would upload and
    the one Garmin stored), so projecting them through the same reducer makes them
    comparable without depending on the many server-added fields, key ordering, or
    float formatting that differ between the two.

    Repeat groups are expanded, not hashed as groups, so a session hashes the same
    whether its six intervals are written out one by one or wrapped in a `6 ×` block.
    That is deliberate: it keeps every workout uploaded before repeat groups existed
    from showing up as "changed" purely because the same session would now be
    *expressed* differently, while a real edit (five reps instead of six, a different
    recovery) still changes the expansion and so the hash.
    """
    steps = []
    for segment in workout.get("workoutSegments") or []:
        for step in _expand_raw_steps(segment.get("workoutSteps") or []):
            end = step.get("endCondition") or {}
            target = step.get("targetType") or {}
            steps.append(
                [
                    (step.get("stepType") or {}).get("stepTypeKey"),
                    end.get("conditionTypeKey"),
                    _round_or_none(step.get("endConditionValue"), 3),
                    target.get("workoutTargetTypeKey"),
                    _round_or_none(step.get("targetValueOne"), 4),
                    _round_or_none(step.get("targetValueTwo"), 4),
                    (step.get("secondaryTargetType") or {}).get("workoutTargetTypeKey"),
                    _round_or_none(step.get("secondaryTargetValueOne"), 4),
                    _round_or_none(step.get("secondaryTargetValueTwo"), 4),
                    step.get("category") or None,
                    step.get("exerciseName") or None,
                    (step.get("strokeType") or {}).get("strokeTypeKey"),
                    (step.get("equipmentType") or {}).get("equipmentTypeKey"),
                    (step.get("description") or "").strip(),
                ]
            )

    projection = {
        "sport": (workout.get("sportType") or {}).get("sportTypeKey"),
        "steps": steps,
        "pool_length": _round_or_none(workout.get("poolLength"), 3),
    }
    return hashlib.sha256(json.dumps(projection, sort_keys=True).encode()).hexdigest()


def legacy_workout_fingerprint(workout: dict) -> str:
    """The fingerprint releases without the Passo marker stored in `garmin_link`. Frozen:
    it only serves to recognise the workouts they uploaded."""
    steps = [
        [
            (step.get("stepType") or {}).get("stepTypeKey"),
            (step.get("endCondition") or {}).get("conditionTypeKey"),
            _round_or_none(step.get("endConditionValue"), 3),
            (step.get("targetType") or {}).get("workoutTargetTypeKey"),
            _round_or_none(step.get("targetValueOne"), 4),
            _round_or_none(step.get("targetValueTwo"), 4),
        ]
        for segment in workout.get("workoutSegments") or []
        for step in _expand_raw_steps(segment.get("workoutSteps") or [])
    ]
    projection = {"sport": (workout.get("sportType") or {}).get("sportTypeKey"), "steps": steps}
    return hashlib.sha256(json.dumps(projection, sort_keys=True).encode()).hexdigest()[:16]


def verification_error(exc: Exception) -> GarminSyncError:
    """What a caller sees when a check before a mutation could not be completed."""
    status = provider_http_status(exc)
    if status == 401:
        return GarminSyncError("Ricollega Garmin prima di riprovare.")
    if status == 429:
        return GarminRateLimitError("Garmin ha chiesto di riprovare più tardi", RATE_LIMIT_COOLDOWN_SECONDS)
    return GarminMutationError(503, "integration_unavailable",
                               "Verifica degli allenamenti Garmin non disponibile. Riprova.")


def _expand_raw_steps(raw_steps: list[dict]) -> list[dict]:
    """Raw Garmin step payloads in execution order, with `RepeatGroupDTO`s expanded
    into their repeated children (nested groups included)."""
    expanded: list[dict] = []
    for raw in raw_steps:
        if raw.get("type") == "RepeatGroupDTO":
            children = _expand_raw_steps(raw.get("workoutSteps") or [])
            expanded.extend(children * int(raw.get("numberOfIterations") or 1))
        else:
            expanded.append(raw)
    return expanded


def _round_or_none(value, digits: int):
    return None if value is None else round(float(value), digits)


def _decode_jwt_expiry(token: str) -> datetime | None:
    """Read a JWT's `exp` claim without verifying its signature -- fine here since the
    token is one this process already trusts (it's what `client.login()` wrote to our
    own tokenstore), and this is a read-only, best-effort display value.
    """
    try:
        payload_segment = token.split(".")[1]
        padded = payload_segment + "=" * (-len(payload_segment) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded))
        exp = payload.get("exp")
        return datetime.fromtimestamp(exp, tz=timezone.utc) if exp else None
    except Exception:  # noqa: BLE001 - malformed/unexpected token shape degrades to "unknown"
        return None


def _days_remaining(expires_at: datetime | None) -> int | None:
    if expires_at is None:
        return None
    delta = expires_at - datetime.now(timezone.utc)
    return max(0, int(delta.total_seconds() // 86400))


def garmin_readonly() -> bool:
    """Test instances set PASSO_GARMIN_READONLY=1: they read the real account but never
    write to it, so a test plan cannot land on (or delete from) the athlete's watch."""
    return os.environ.get("PASSO_GARMIN_READONLY", "").strip().lower() in {"1", "true", "yes"}


_WRITE_PREFIXES = ("add_", "set_", "delete_", "upload_", "create_", "update_", "remove_", "schedule_", "unschedule_", "request_")


class _ReadOnlyGarmin:
    """Wraps a logged-in Garmin client: reads pass through, writes are simulated with
    the same response shape the callers read (`workoutId`, `workoutScheduleId`)."""

    _next_fake_id = 9_000_000_000

    def __init__(self, inner: Garmin) -> None:
        self._inner = inner

    @classmethod
    def _fake_id(cls) -> int:
        cls._next_fake_id += 1
        return cls._next_fake_id

    def connectapi(self, path: str, method: str = "GET", **kwargs):
        if method.upper() != "GET":
            logger.info("garmin read-only: skipped %s %s", method, path)
            return {}
        # The library's `connectapi` is always a GET and rejects a `method` argument.
        return self._inner.connectapi(path, **kwargs)

    def __getattr__(self, name: str):
        attr = getattr(self._inner, name)
        if not (callable(attr) and name.startswith(_WRITE_PREFIXES)):
            return attr

        def simulated(*args, **kwargs):
            logger.info("garmin read-only: simulated %s", name)
            if name == "upload_workout":
                return {"workoutId": self._fake_id()}
            if name == "schedule_workout":
                return {"workoutScheduleId": self._fake_id()}
            return {}

        return simulated


class GarminSync:
    """Thin wrapper around `garminconnect.Garmin` for training-plan import/export."""

    def __init__(
        self,
        email: str | None = None,
        password: str | None = None,
        tokenstore: str | None = None,
        state_path: str | None = None,
        prompt_mfa: Callable[[], str] | None = None,
        return_on_mfa: bool = False,
    ):
        # The environment's credentials are the CLI's, for a one-person local setup. The
        # server always passes a per-user tokenstore: there they must never apply, or a
        # user without a saved session would be logged into whoever's account the server
        # happens to carry (it happened locally once GARMIN_EMAIL was set).
        per_user = tokenstore is not None
        self._email = email or (None if per_user else os.getenv("GARMIN_EMAIL"))
        self._password = password or (None if per_user else os.getenv("GARMIN_PASSWORD"))
        self._tokenstore = tokenstore or os.getenv("GARMIN_TOKENSTORE", DEFAULT_TOKENSTORE_PATH)
        self._state_path = Path(state_path or os.getenv("GARMIN_LOGIN_STATE", DEFAULT_LOGIN_STATE_PATH))
        self._prompt_mfa = prompt_mfa
        self._return_on_mfa = return_on_mfa
        self._client: Garmin | None = None

    # ---- login throttling state --------------------------------------------------------

    def _read_state(self) -> dict:
        try:
            return json.loads(self._state_path.read_text())
        except (OSError, ValueError):
            return {}

    def _write_state(self, state: dict) -> None:
        try:
            self._state_path.write_text(json.dumps(state))
        except OSError:
            pass  # A missing cooldown record must never break an otherwise working run.

    def _clear_state(self) -> None:
        self._state_path.unlink(missing_ok=True)

    def _cooldown_remaining(self) -> int:
        """Seconds still to wait before another login may be attempted."""
        state = self._read_state()
        until = state.get("retry_after", 0)
        return max(0, int(until - time.time()))

    def _record_failure(self, rate_limited: bool) -> None:
        state = self._read_state()
        failures = int(state.get("failures", 0)) + 1
        if rate_limited:
            cooldown = RATE_LIMIT_COOLDOWN_SECONDS
        else:
            index = min(failures - 1, len(AUTH_FAILURE_COOLDOWN_SECONDS) - 1)
            cooldown = AUTH_FAILURE_COOLDOWN_SECONDS[index]
        self._write_state(
            {
                "failures": failures,
                "retry_after": time.time() + cooldown,
                "reason": "rate_limited" if rate_limited else "auth_failed",
            }
        )

    def _has_cached_tokens(self) -> bool:
        path = Path(self._tokenstore).expanduser()
        return path.exists() and any(path.iterdir()) if path.is_dir() else path.exists()

    # ---- login -------------------------------------------------------------------------

    def _persist_tokens(self, client: Garmin) -> None:
        inner = getattr(client, "client", None)
        if inner is not None and hasattr(inner, "dump") and self._tokenstore:
            inner.dump(self._tokenstore)

    def login(self) -> None:
        # Everything below the network call is checked first, so a run that cannot
        # possibly succeed costs Garmin zero login requests.
        has_cached_tokens = self._has_cached_tokens()

        # Credentials are only required to establish a *new* session. A cached one
        # (e.g. from an earlier web-form /garmin/connect call, whose email/password
        # this process never sees again) must resume via tokenstore alone -- callers
        # like GET /garmin/workouts intentionally construct GarminSync() with no
        # credentials and rely on exactly this.
        if not has_cached_tokens and (not self._email or not self._password):
            raise GarminMissingCredentials("Missing Garmin credentials")

        # A cached session usually needs no login request at all, so the cooldown only
        # guards the case where we would actually hit Garmin's SSO.
        if not has_cached_tokens:
            remaining = self._cooldown_remaining()
            if remaining:
                reason = self._read_state().get("reason", "auth_failed")
                detail = (
                    "Garmin rate-limited this IP"
                    if reason == "rate_limited"
                    else "the previous login failed"
                )
                raise GarminRateLimitError(
                    f"Login temporarily blocked locally: {detail}. "
                    f"Wait {remaining // 60}m {remaining % 60}s before retrying, "
                    "and double-check your credentials in the meantime. "
                    "Retrying sooner only deepens Garmin's rate limit.",
                    retry_after_seconds=remaining,
                )

        if self._return_on_mfa:
            client = Garmin(
                email=self._email,
                password=self._password,
                prompt_mfa=self._prompt_mfa,
                return_on_mfa=True,
            )
        else:
            client = Garmin(email=self._email, password=self._password, prompt_mfa=self._prompt_mfa)
        try:
            result = client.login(tokenstore=self._tokenstore)
        except GarminConnectTooManyRequestsError as exc:
            self._record_failure(rate_limited=True)
            raise GarminRateLimitError(
                "Garmin rate-limited this IP (HTTP 429). "
                f"Wait at least {RATE_LIMIT_COOLDOWN_SECONDS // 60} minutes before retrying. "
                "This is tied to your IP/network, not only your account.",
                retry_after_seconds=RATE_LIMIT_COOLDOWN_SECONDS,
            ) from exc
        except GarminConnectAuthenticationError as exc:
            self._record_failure(rate_limited=False)
            raise GarminSyncError("Garmin ha rifiutato l'accesso. Verifica email e password.") from exc
        except GarminConnectConnectionError as exc:
            raise GarminSyncError("Could not reach Garmin Connect") from exc

        if isinstance(result, tuple) and len(result) == 2 and result[0] == "needs_mfa":
            raise GarminMfaRequiredError(
                "Garmin Connect requires a verification code (MFA).",
                client_state=result[1],
            )

        # In return_on_mfa mode, garminconnect returns early without dumping tokens
        # when credentials succeed directly without an MFA challenge.
        if self._return_on_mfa:
            self._persist_tokens(client)

        self._clear_state()
        _enable_connection_reuse(client)
        self._client = client

    def resume_login(self, client_state: dict, mfa_code: str) -> None:
        """Complete an interactive MFA login using the state returned by `login()`."""
        client = Garmin()
        try:
            client.resume_login(client_state, mfa_code.strip())
        except GarminConnectTooManyRequestsError as exc:
            self._record_failure(rate_limited=True)
            raise GarminRateLimitError(
                "Garmin rate-limited this IP (HTTP 429). "
                f"Wait at least {RATE_LIMIT_COOLDOWN_SECONDS // 60} minutes before retrying. "
                "This is tied to your IP/network, not only your account.",
                retry_after_seconds=RATE_LIMIT_COOLDOWN_SECONDS,
            ) from exc
        except GarminConnectAuthenticationError as exc:
            self._record_failure(rate_limited=False)
            raise GarminSyncError(
                "Garmin Connect verification failed. "
                "Check the verification code and try again."
            ) from exc
        except GarminConnectConnectionError as exc:
            raise GarminSyncError("Could not reach Garmin Connect") from exc

        self._persist_tokens(client)
        self._clear_state()
        _enable_connection_reuse(client)
        self._client = client

    def connection_status(self) -> dict:
        """Report cached-session/cooldown state without making a network call.

        Additive, read-only helper for a status endpoint: lets a caller show whether
        Garmin is connected (or why not, and for how much longer) without attempting,
        and risking, a real login.
        """
        if self._has_cached_tokens():
            return {
                "connected": True,
                "cooldown_active": False,
                "retry_after_seconds": 0,
                "reason": None,
                "session_expires_in_days": _days_remaining(self.session_expires_at()),
            }

        remaining = self._cooldown_remaining()
        if remaining:
            reason = self._read_state().get("reason", "auth_failed")
            return {
                "connected": False,
                "cooldown_active": True,
                "retry_after_seconds": remaining,
                "reason": reason,
                "session_expires_in_days": None,
            }

        return {
            "connected": False,
            "cooldown_active": False,
            "retry_after_seconds": 0,
            "reason": None,
            "session_expires_in_days": None,
        }

    def session_expires_at(self) -> datetime | None:
        """Best-effort expiry of the cached session token (settings screen 15),
        decoded straight from the tokenstore -- no network call, no signature check
        (we already trust this token: it's the one this process itself wrote out).
        `None` when there's no cached token or its `exp` claim can't be read; this is
        informational only and never gates whether a session counts as connected.
        """
        token = self._read_cached_di_token()
        return _decode_jwt_expiry(token) if token else None

    def _tokenstore_file(self) -> Path:
        path = Path(self._tokenstore).expanduser()
        if path.is_dir() or not path.name.endswith(".json"):
            path = path / "garmin_tokens.json"
        return path

    def _read_cached_di_token(self) -> str | None:
        try:
            data = json.loads(self._tokenstore_file().read_text())
        except (OSError, ValueError):
            return None
        return data.get("di_token")

    def _cached_profile_name(self) -> str | None:
        """The name `garminconnect` already read during login, free of any call.

        Its `login()` fetches the social profile itself and keeps the names off it (see
        api/garmin_session.py) -- so even when `user_profile`'s own fetch fails there is
        usually still a name to show, just no photo.
        """
        for attr in ("full_name", "display_name"):
            name = getattr(self._client, attr, None)
            if isinstance(name, str) and name.strip():
                return name.strip()
        return None

    def user_profile(self) -> dict:
        """Best-effort account name + avatar URL, the fallback behind Strava's own.

        Read straight from Garmin's social-profile endpoint: `garminconnect` caches only
        the names off it (`display_name`/`full_name`) and drops the image URLs, and like
        `device_info` this is a nice-to-have -- an unreachable or reshaped endpoint
        degrades to `None`s so the avatar just falls back instead of the screen failing.
        """
        try:
            profile = self.client.connectapi("/userprofile-service/socialProfile")
        except Exception:  # noqa: BLE001 - profile info is a nice-to-have, never fatal
            logger.warning("socialProfile failed, degrading to the cached name", exc_info=True)
            return {"name": self._cached_profile_name(), "image_url": None}

        if not isinstance(profile, dict):
            return {"name": self._cached_profile_name(), "image_url": None}

        name = (
            profile.get("fullName")
            or profile.get("displayName")
            or profile.get("userName")
            or self._cached_profile_name()
        )
        image_url = (
            profile.get("profileImageUrlLarge")
            or profile.get("profileImageUrlMedium")
            or profile.get("profileImageUrlSmall")
        )
        if not isinstance(image_url, str) or not image_url.startswith("http"):
            image_url = None
        return {"name": (name or "").strip() or None, "image_url": image_url}

    def body_metrics(self, lookback_days: int = 30) -> dict:
        """Best-effort weight + the personal figures fuelling targets are scaled by.

        Two sources, in falling order of trust, because most runners are one or the
        other and neither alone covers them:

        1. **The scale.** `get_body_composition` over the last `lookback_days`, newest
           entry wins. This is a measurement, with a date, and it moves.
        2. **The profile field.** `get_user_profile`'s `userData.weight` -- typed in
           once at signup and possibly years stale, but for a runner without a smart
           scale it is the only weight Garmin holds, and a stale weight beats a
           reference one.

        Weights come back from Garmin in **grams** in both places. Height is in
        centimetres. Everything degrades to `None` field by field rather than raising:
        this feeds a nutrition screen that already has a no-weight state, so an
        unavailable figure is a supported outcome, not an error (same discipline as
        `body_insights.py` around the undocumented wellness fields).
        """
        result: dict = {
            "weight_kg": None,
            "measured_on": None,
            "source": None,
            "height_cm": None,
            "birth_date": None,
            "gender": None,
        }

        today = date_type.today()
        try:
            composition = self.client.get_body_composition(
                (today - timedelta(days=lookback_days)).isoformat(), today.isoformat()
            )
        except Exception:  # noqa: BLE001 - a missing scale is the common case, not a failure
            logger.warning("get_body_composition failed, falling back to the profile weight", exc_info=True)
            composition = None

        entries = (composition or {}).get("dateWeightList") if isinstance(composition, dict) else None
        if isinstance(entries, list) and entries:
            # Newest first: the list comes back ascending, and a weigh-in from three
            # weeks ago should not overwrite this morning's.
            latest = max(
                (e for e in entries if isinstance(e, dict) and isinstance(e.get("weight"), (int, float))),
                key=lambda e: e.get("calendarDate") or "",
                default=None,
            )
            if latest:
                result["weight_kg"] = round(latest["weight"] / 1000, 1)
                result["measured_on"] = latest.get("calendarDate")
                result["source"] = "scale"

        try:
            profile = self.client.get_user_profile()
        except Exception:  # noqa: BLE001 - same rule: personal figures are never fatal
            logger.warning("get_user_profile failed, degrading to what the scale gave", exc_info=True)
            return result

        user_data = profile.get("userData") if isinstance(profile, dict) else None
        if not isinstance(user_data, dict):
            return result

        height = user_data.get("height")
        if isinstance(height, (int, float)) and height > 0:
            result["height_cm"] = round(height, 1)
        birth_date = user_data.get("birthDate")
        if isinstance(birth_date, str) and birth_date:
            result["birth_date"] = birth_date
        gender = user_data.get("gender")
        if isinstance(gender, str) and gender:
            result["gender"] = gender.lower()

        if result["weight_kg"] is None:
            weight = user_data.get("weight")
            if isinstance(weight, (int, float)) and weight > 0:
                result["weight_kg"] = round(weight / 1000, 1)
                result["source"] = "profile"

        return result

    def lactate_threshold(self, lookback_days: int = 180) -> dict:
        """Garmin's own estimate of lactate-threshold heart rate and speed.

        The anchor every training zone in `intensity.py` is derived from, and the reason
        that module refuses to fall back on 220-minus-age: this figure comes out of the
        athlete's own guided tests and hard sessions, while the age formula carries a
        standard error wider than the zones it would be defining.

        Degrades to `{}` like every other wellness read here -- `intensity` has a
        "no zones, no analysis" state, and a missing estimate is a supported outcome.
        """
        today = date_type.today()
        try:
            data = self.client.get_lactate_threshold(
                start_date=(today - timedelta(days=lookback_days)).isoformat(),
                end_date=today.isoformat(),
                latest=True,
            )
        except Exception:  # noqa: BLE001 - an unsupported watch simply has no estimate
            logger.warning("lactate threshold unavailable, zones will need another anchor", exc_info=True)
            return {}

        # Undocumented shape, and not the flat one it looks like it should be: the
        # figures arrive nested under `speed_and_heart_rate` (running and cycling in the
        # same object) with running power alongside them under `power`. Reading the top
        # level -- which the first version of this did -- finds nothing at all and
        # silently reports "no threshold", which is how the zones screen ended up in its
        # empty state on an account that has the number.
        if isinstance(data, list):
            data = data[-1] if data else None
        if not isinstance(data, dict):
            return {}

        nested = data.get("speed_and_heart_rate")
        source = nested if isinstance(nested, dict) else data
        power = data.get("power") if isinstance(data.get("power"), dict) else {}

        result: dict = {}
        heart_rate = source.get("heartRate") or source.get("lactateThresholdHeartRate")
        if isinstance(heart_rate, (int, float)) and heart_rate > 0:
            result["threshold_hr"] = round(heart_rate)

        cycling_hr = source.get("heartRateCycling")
        if isinstance(cycling_hr, (int, float)) and cycling_hr > 0:
            result["threshold_hr_cycling"] = round(cycling_hr)

        ftp = power.get("functionalThresholdPower")
        if isinstance(ftp, (int, float)) and ftp > 0:
            result["threshold_power_w"] = round(ftp)

        # `speed` comes back on a scale this API does not document and which does not
        # read as metres per second (a threshold "speed" of 0.35 would be a walk). It is
        # deliberately not converted into a pace: publishing a number whose unit is a
        # guess is exactly what the rest of this codebase refuses to do. The heart rate
        # is unambiguous, and it is the one the zones are built on.
        return result

    def device_info(self) -> dict:
        """Best-effort primary-device name + last-sync time (settings screen 15).

        Like body_insights.py's wellness extraction, `garminconnect`'s device
        endpoints are not officially documented, so an unknown/renamed field degrades
        to `None` rather than raising.
        """
        try:
            last_used = self.client.get_device_last_used()
        except Exception:  # noqa: BLE001 - device info is a nice-to-have, never fatal
            logger.warning("get_device_last_used failed, degrading to unavailable", exc_info=True)
            return {"device_name": None, "last_synced_at": None}

        if not isinstance(last_used, dict):
            return {"device_name": None, "last_synced_at": None}

        name = (
            last_used.get("productDisplayName")
            or last_used.get("deviceName")
            or last_used.get("lastUsedDeviceName")
        )
        upload_ms = last_used.get("lastUsedDeviceUploadTime") or last_used.get("imageLastSyncTime")
        synced_at = (
            datetime.fromtimestamp(upload_ms / 1000, tz=timezone.utc)
            if isinstance(upload_ms, (int, float))
            else None
        )
        return {"device_name": name, "last_synced_at": synced_at}

    def disconnect(self) -> None:
        """Drop the cached Garmin session so the device goes back to "not connected".

        Garmin has no app-initiated "log out" concept here -- this only forgets the
        locally cached token. The same credentials can always reconnect afterwards.
        """
        path = Path(self._tokenstore).expanduser()
        if path.is_dir():
            shutil.rmtree(path, ignore_errors=True)
        else:
            path.unlink(missing_ok=True)
        self._client = None

    @property
    def client(self) -> Garmin:
        if self._client is None:
            raise GarminSyncError("Not logged in - call login() first")
        if garmin_readonly():
            return _ReadOnlyGarmin(self._client)  # type: ignore[return-value]
        return self._client

    # ---- workout creation & scheduling -------------------------------------------------

    def probe_workout_types(self) -> dict:
        """Read-only: the sport and step codes Garmin's own workout editor uses, and the
        sports of the workouts already saved on the account.

        The codes in `SPORT_TYPE_PAYLOAD` came from community sources that disagree
        (swimming 3 or 4? strength 5 or 6?). This reads them from the account itself,
        creating and deleting nothing.
        """
        out: dict = {}
        try:
            out["types"] = self.client.connectapi("/workout-service/workout/types")
        except Exception as exc:  # noqa: BLE001 - each half is reported on its own
            out["types_error"] = f"{type(exc).__name__}: {str(exc)[:200]}"
        try:
            seen: dict[str, dict] = {}
            for workout in self.client.get_workouts(0, 200) or []:
                sport = workout.get("sportType") or {}
                key = f"{sport.get('sportTypeId')}:{sport.get('sportTypeKey')}"
                entry = seen.setdefault(key, {"sportType": sport, "count": 0, "example_id": workout.get("workoutId")})
                entry["count"] += 1
            out["saved_workout_sports"] = list(seen.values())
        except Exception as exc:  # noqa: BLE001
            out["saved_workouts_error"] = f"{type(exc).__name__}: {str(exc)[:200]}"
        return out

    def workout_json(self, workout_id: int) -> dict:
        """Read-only: one saved workout exactly as Garmin stores it."""
        return self.client.get_workout_by_id(workout_id)

    def build_workout_payload(self, session: TrainingSession) -> dict:
        # Never raises on the sport: `replace_session` deletes the old workout *before*
        # creating the new one.
        sport = sport_from_garmin_key(session.sport)
        sport_type = SPORT_TYPE_PAYLOAD[sport]

        if session.steps:
            workout_steps, _ = _build_steps_payload(session.steps, start_order=1)
            estimated_duration_secs = int(
                sum(
                    step.duration_value * 60
                    for step in flatten_steps(session.steps)
                    if step.duration_type == "time"
                )
            )
        else:
            workout_steps = [
                {
                    "type": "ExecutableStepDTO",
                    "stepOrder": 1,
                    "stepType": STEP_TYPE_PAYLOAD["interval"],
                    "endCondition": LAP_BUTTON_CONDITION_PAYLOAD,
                    "targetType": NO_TARGET_PAYLOAD,
                }
            ]
            estimated_duration_secs = 0

        payload = {
            "workoutName": session.title,
            "description": session.description,
            "sportType": sport_type,
            "estimatedDurationInSecs": estimated_duration_secs,
            "workoutSegments": [
                {
                    "segmentOrder": 1,
                    "sportType": sport_type,
                    "workoutSteps": workout_steps,
                }
            ],
        }
        if sport == "swimming":
            # The pool sits on the workout: the watch counts lengths of this size.
            payload["poolLength"] = float(session.pool_length_m or DEFAULT_POOL_LENGTH_M)
            payload["poolLengthUnit"] = POOL_LENGTH_UNIT_PAYLOAD
        return payload

    def create_and_schedule(self, session: TrainingSession) -> SyncResult:
        try:
            payload = self.build_workout_payload(session)
            created = self.client.upload_workout(payload)
            workout_id = created["workoutId"]
            self.client.schedule_workout(workout_id, session.date.isoformat())
        except Exception as exc:  # noqa: BLE001 - reported per-entry, not fatal to the run
            return SyncResult(session=session, success=False, error=str(exc))
        return SyncResult(session=session, success=True)

    def sync_all(self, sessions: list[TrainingSession]) -> list[SyncResult]:
        return [self.create_and_schedule(session) for session in sessions]

    def diff_plan(self, sessions: list[TrainingSession], check_content: bool = False) -> PlanDiff:
        """Compare a plan against the calendar over the plan's own date range.

        Sessions are matched on (date, title), so re-importing a file only adds what
        is genuinely missing instead of duplicating everything already scheduled.

        With check_content, each matched session is additionally fetched and content-
        hashed, so edits that keep the same date and title are detected too. That costs
        one extra API call per matched session, hence the opt-in.
        """
        if not sessions:
            return PlanDiff(to_create=[], already_present=[], extra_on_garmin=[])

        start = min(session.date for session in sessions)
        end = max(session.date for session in sessions)
        existing = self.list_scheduled_workouts(start, end)

        by_key = {session_key(w.date, w.title): w for w in existing}
        plan_keys = {session_key(s.date, s.title) for s in sessions}

        to_create, already_present, matched = [], [], []
        for session in sessions:
            match = by_key.get(session_key(session.date, session.title))
            if match is None:
                to_create.append(session)
                continue

            already_present.append(session)
            if check_content:
                matched.append((session, match))

        # The per-session content fetches are independent reads, so they go out
        # concurrently (bounded -- see MAX_PARALLEL_READS): serially, a full week made
        # check_content cost roughly as much as the whole rest of the diff put together.
        changed = []
        if matched:
            with ThreadPoolExecutor(max_workers=MAX_PARALLEL_READS) as pool:
                comparisons = [pool.submit(self._compare_content, s, w) for s, w in matched]
                changed = [result for call in comparisons if (result := call.result()) is not None]

        return PlanDiff(
            to_create=to_create,
            already_present=already_present,
            extra_on_garmin=[w for w in existing if session_key(w.date, w.title) not in plan_keys],
            changed=changed,
            content_checked=check_content,
        )

    def _compare_content(self, session: TrainingSession, workout: ScheduledWorkout) -> ChangedSession | None:
        try:
            remote = self.client.get_workout_by_id(workout.workout_id)
        except Exception as exc:  # noqa: BLE001 - surfaced as a clean CLI error
            raise GarminSyncError(
                f"Could not read the scheduled workout for {workout.date} ({workout.title!r})"
            ) from exc

        local_hash = workout_fingerprint(self.build_workout_payload(session))
        remote_hash = workout_fingerprint(remote)
        if local_hash == remote_hash:
            return None
        return ChangedSession(
            session=session, workout=workout, local_hash=local_hash, remote_hash=remote_hash
        )

    def replace_session(self, change: ChangedSession, *, confirm_external_ids: list[int] | None = None) -> SyncResult:
        """Apply an edited session, scheduling a new date before releasing the old one."""
        return self.replace_all([change], confirm_external_ids=confirm_external_ids)[0]

    def replace_all(
        self, changes: list[ChangedSession], *, confirm_external_ids: list[int] | None = None,
        track: Callable | None = None,
        apply_owned: Callable | None = None,
    ) -> list[SyncResult]:
        if not changes:
            return []
        dates = {change.workout.scheduled_workout_id: change.session.date for change in changes
                 if change.session.date != change.workout.date}
        verified = self._preflight_workouts([change.workout for change in changes], confirm_external_ids,
                                            move_dates=dates, ours=getattr(track, "ours", None))
        results = []
        for change, checked in zip(changes, verified):
            workout = checked.source
            if checked.definition is None:
                results.append(SyncResult(session=change.session, success=True))
                continue
            if apply_owned and (result := apply_owned(change, workout or checked.destination, checked.definition)) is not None:
                results.append(result)
                continue
            if change.session.date != change.workout.date:
                try:
                    result = self._move_verified_workout(change.workout, checked, change.session.date, track=track)
                except GarminMutationError as exc:
                    results.append(SyncResult(change.session, False, str(exc)))
                    continue
                if result.success:
                    try:
                        self.update_calendar_workout(change.workout.workout_id, change.session, checked.definition,
                                                     managed_token=marker_token(checked.definition))
                    except Exception:
                        logger.warning("Aggiornamento del workout Garmin non confermato", exc_info=True)
                        results.append(SyncResult(change.session, False, "La nuova data è su Garmin. Le modifiche all’allenamento non sono confermate. Riprova."))
                        continue
                results.append(SyncResult(change.session, result.success, result.error))
                continue
            deleted = self._delete_verified_workout(workout)
            if deleted.success:
                results.append(self.create_and_schedule(change.session))
            else:
                results.append(SyncResult(session=change.session, success=False, error=deleted.error))
        return results

    # ---- listing & deleting existing workouts ------------------------------------------

    def list_scheduled_workouts(self, start: date_type, end: date_type) -> list[ScheduledWorkout]:
        results: list[ScheduledWorkout] = []
        # Garmin's per-month calendar response includes the full leading/trailing week
        # that spills into the neighboring month (so its own month view can render whole
        # weeks) -- a range spanning a month boundary therefore sees the boundary week's
        # entries twice, once from each month's response. `seen_ids` dedupes on the one
        # thing that's stable across both copies: the calendar entry's own id.
        seen_ids: set[int] = set()
        year, month = start.year, start.month
        while (year, month) <= (end.year, end.month):
            try:
                data = self.client.get_scheduled_workouts(year, month)
            except GarminConnectTooManyRequestsError as exc:
                raise GarminRateLimitError("Garmin ha chiesto di riprovare più tardi",
                                           retry_after_seconds=RATE_LIMIT_COOLDOWN_SECONDS) from exc
            except Exception as exc:  # noqa: BLE001 - surfaced as a clean CLI error
                raise GarminSyncError(
                    f"Could not read the Garmin calendar for {year}-{month:02d}"
                ) from exc
            for item in _extract_calendar_items(data):
                scheduled = _parse_calendar_item(item)
                if scheduled and start <= scheduled.date <= end and scheduled.scheduled_workout_id not in seen_ids:
                    seen_ids.add(scheduled.scheduled_workout_id)
                    results.append(scheduled)
            year, month = (year + 1, 1) if month == 12 else (year, month + 1)
        results.sort(key=lambda w: w.date)
        return results

    def get_workout_session(self, workout_id: int, date: date_type, sport: str, title: str) -> TrainingSession:
        """The full step structure Garmin holds for a workout, as a `TrainingSession` --
        lets a live Garmin-calendar workout (no local plan behind it) be shown with the
        same step-by-step detail as an imported plan's session (see `web`'s
        `/workout/[id]` route). `date`/`sport`/`title` come from the caller's own
        `ScheduledWorkout` (the calendar entry), since a workout definition on its own
        carries no calendar date -- only `get_workout_by_id`'s structure is read here.

        The sport is brought back into the file format on the way in: the calendar hands
        out Garmin's own key (strength training is "fitness_equipment"), and this session
        is editable -- saving it goes back through `build_workout_payload`, which is
        keyed by the file-format value.
        """
        try:
            remote = self.client.get_workout_by_id(workout_id)
        except Exception as exc:  # noqa: BLE001 - surfaced as a clean CLI error
            raise GarminSyncError(f"Could not read workout {workout_id}") from exc

        steps: list[SessionStep] = []
        for segment in remote.get("workoutSegments") or []:
            steps.extend(_parse_workout_steps(segment.get("workoutSteps") or []))

        description = remote.get("description")
        if isinstance(description, str):
            description = re.sub(r"^\[Passo:[0-9a-f]{32}\](?:\r?\n|$)", "", description) or None
        return TrainingSession(
            date=date,
            sport=sport_from_garmin_key(sport),
            title=title,
            description=description,
            steps=steps,
            pool_length_m=float(remote["poolLength"]) if remote.get("poolLength") else None,
        )

    def list_activities(self, start: date_type, end: date_type) -> list[CompletedActivity]:
        """Actually-completed activities in a date range (not the planned calendar --
        see `list_scheduled_workouts` for that). Used to show real done-vs-planned
        progress instead of the planned/scheduled state alone.
        """
        try:
            data = self.client.get_activities_by_date(start.isoformat(), end.isoformat())
        except Exception as exc:  # noqa: BLE001 - surfaced as a clean CLI error
            raise GarminSyncError(f"Could not read Garmin activities for {start}..{end}") from exc

        results = [a for item in data if (a := _parse_activity_item(item)) is not None]
        results.sort(key=lambda a: a.date)
        return results

    def get_activity_streams(self, activity_id: int) -> dict[str, list] | None:
        """One activity's heart rate, speed and time, sample by sample.

        Returned under Strava's channel names (`heartrate`, `velocity_smooth`, `time`) so
        the stored history has one shape whichever source wrote it, and nothing that reads
        it has to know. `None` when Garmin has no usable detail for the activity.

        No polyline: the GPS track is the bulk of the payload and nothing here reads it.
        """
        try:
            details = self.client.get_activity_details(
                str(activity_id), maxchart=ACTIVITY_DETAIL_MAX_SAMPLES, maxpoly=0
            )
        except GarminConnectTooManyRequestsError as exc:
            raise GarminRateLimitError(
                f"Garmin rate-limited this IP (HTTP 429) reading activity {activity_id}",
                retry_after_seconds=RATE_LIMIT_COOLDOWN_SECONDS,
            ) from exc
        except Exception as exc:  # noqa: BLE001 - surfaced as a clean per-activity error
            raise GarminSyncError(f"Could not read Garmin activity {activity_id}") from exc
        return parse_activity_streams(details)

    def get_activity_hr_source(self, activity_id: int) -> str | None:
        """Where this activity's heart rate came from: `chest_strap`, `wrist` or None.

        One summary call per activity -- the details payload the streams come from does
        not list the paired sensors.
        """
        try:
            summary = self.client.get_activity(str(activity_id))
        except GarminConnectTooManyRequestsError as exc:
            raise GarminRateLimitError(
                f"Garmin rate-limited this IP (HTTP 429) reading activity {activity_id}",
                retry_after_seconds=RATE_LIMIT_COOLDOWN_SECONDS,
            ) from exc
        except Exception as exc:  # noqa: BLE001 - surfaced as a clean per-activity error
            raise GarminSyncError(f"Could not read Garmin activity {activity_id}") from exc
        return parse_hr_source(summary)

    def select_workouts(
        self,
        workouts: list[ScheduledWorkout],
        sport: str | None = None,
        title_match: str | None = None,
    ) -> list[ScheduledWorkout]:
        selected = workouts
        if sport:
            selected = [w for w in selected if w.sport == sport]
        if title_match:
            needle = title_match.lower()
            selected = [w for w in selected if needle in w.title.lower()]
        return selected

    def _preflight_workouts(
        self,
        workouts: list[ScheduledWorkout],
        confirm_external_ids: list[int] | None,
        managed_tokens: Mapping[int, Set[str]] | None = None,
        *,
        move_dates: Mapping[int, date_type] | None = None,
        ours: Callable | None = None,
    ) -> list[_VerifiedCalendarChange]:
        """Every check before the first write. A move onto a day that already has the same
        workout is refused, unless `ours(source, entry)` says that entry is where this very
        move already put it (see garmin_push.move_arrivals)."""
        if garmin_readonly():
            raise GarminMutationError(409, "read_only", "Modifiche Garmin disattivate in modalità di sola lettura")

        definitions: dict[int, dict | None] = {}
        months: dict[tuple[int, int], set[date_type]] = {}
        calendar = {}
        move_dates = move_dates or {}
        try:
            for workout in workouts:
                workout_id = workout.workout_id
                if workout_id not in definitions:
                    definitions[workout_id] = read_remote_workout(self, workout_id)
                if definitions[workout_id] is not None:
                    for day in (workout.date, move_dates.get(workout.scheduled_workout_id, workout.date)):
                        months.setdefault((day.year, day.month), set()).add(day)
            for days in months.values():
                for entry in self.list_scheduled_workouts(min(days), max(days)):
                    calendar[(entry.workout_id, entry.scheduled_workout_id, entry.date)] = entry
        except GarminRateLimitError:
            raise
        except Exception as exc:
            raise verification_error(exc) from exc

        verified = []
        external = []
        tokens = managed_tokens or {}
        for workout in workouts:
            workout_id = workout.workout_id
            remote = definitions[workout_id]
            if remote is None:
                # Gone already is fine for a deletion; there is nothing left to move.
                if workout.scheduled_workout_id in move_dates:
                    raise GarminMutationError(409, "workout_changed",
                                              "L’allenamento non è più su Garmin. Aggiorna il calendario.")
                verified.append(_VerifiedCalendarChange(None, None, None))
                continue
            entry = calendar.get((workout_id, workout.scheduled_workout_id, workout.date))
            new_date = move_dates.get(workout.scheduled_workout_id)
            destination = None
            if entry is not None and entry.date == new_date:  # nothing to move on Garmin
                destination = entry
            elif new_date is not None:
                # With the source gone from its old day, the same calendar ID here is that entry, moved.
                others = [item for item in calendar.values() if item.workout_id == workout_id and item.date == new_date]
                if len(others) > 1 or (others and entry is not None and not self._arrived(entry, others[0], ours)):
                    raise GarminMutationError(409, "workout_changed", OCCUPIED_DAY)
                destination = others[0] if others else None
            if entry is None and destination is None:
                raise GarminMutationError(409, "workout_changed", "Il calendario Garmin è cambiato. Aggiorna e riprova.")
            title = remote.get("workoutName")
            if entry and isinstance(title, str) and title:
                entry = replace(entry, title=title)
            verified.append(_VerifiedCalendarChange(entry, destination, remote))
            if not any(has_passo_marker(remote, token) for token in tokens.get(workout_id, ())):
                confirmed_entry = entry or destination
                external.append(replace(confirmed_entry, title=title) if isinstance(title, str) and title else confirmed_entry)

        supplied = confirm_external_ids or []
        confirmed = set(supplied)
        absent = {workout_id for workout_id, remote in definitions.items() if remote is None}
        if len(confirmed) != len(supplied) or confirmed - absent != {entry.workout_id for entry in external}:
            raise GarminMutationError(409, "external_workout", "Conferma gli allenamenti esterni indicati.",
                                      workouts=external)
        return verified

    # (source, destination) calendar IDs of moves this object scheduled and Garmin answered for.
    _scheduled_moves: frozenset[tuple[int, int]] = frozenset()

    def _arrived(self, source: ScheduledWorkout, destination: ScheduledWorkout, ours: Callable | None) -> bool:
        pair = (source.scheduled_workout_id, destination.scheduled_workout_id)
        return pair in self._scheduled_moves or bool(ours and ours(source, destination))

    def _delete_verified_workout(self, workout: ScheduledWorkout) -> DeleteResult:
        try:
            for write, identifier in ((self.client.unschedule_workout, workout.scheduled_workout_id),
                                      (self.client.delete_workout, workout.workout_id)):
                try:
                    write(identifier)
                except Exception as exc:
                    if provider_http_status(exc) != 404:
                        raise
        except Exception as exc:  # noqa: BLE001 - reported per-workout, not fatal to the run
            return DeleteResult(workout=workout, success=False, error=str(exc))
        return DeleteResult(workout=workout, success=True)

    def delete_workout(self, workout: ScheduledWorkout, *, confirm_external_ids: list[int] | None = None) -> DeleteResult:
        return self.delete_all([workout], confirm_external_ids=confirm_external_ids)[0]

    def delete_all(
        self,
        workouts: list[ScheduledWorkout],
        *,
        confirm_external_ids: list[int] | None = None,
        managed_tokens: Mapping[int, Set[str]] | None = None,
        passo_entries: Set[int] = frozenset(),
    ) -> list[DeleteResult]:
        """Take the chosen entries off the calendar. A library workout goes only once no
        other entry schedules it: deleting it would take those with it. `passo_entries`
        are the calendar IDs Passo recorded as its own, which go together."""
        tokens = managed_tokens or {}
        verified = self._preflight_workouts(workouts, confirm_external_ids, tokens)
        results = [DeleteResult(workout, success=True) for workout in workouts]
        chosen: dict[int, list[tuple[int, _VerifiedCalendarChange]]] = {}
        for index, checked in enumerate(verified):
            if checked.source:
                results[index] = DeleteResult(checked.source, success=True)
                chosen.setdefault(checked.source.workout_id, []).append((index, checked))
        if not chosen:
            return results

        selected = {checked.source.scheduled_workout_id for items in chosen.values() for _, checked in items}
        try:
            calendar = self._calendar_around([checked.source.date for items in chosen.values()
                                              for _, checked in items])
        except Exception:  # noqa: BLE001 - without it nothing proves the definition is unused
            logger.warning("Calendario Garmin non letto: i workout restano in libreria", exc_info=True)
            calendar = None

        for workout_id, items in chosen.items():
            failed = False
            for index, checked in items:
                try:
                    self.unschedule_calendar_entry(checked.source)
                except Exception as exc:  # noqa: BLE001 - reported per-workout, not fatal to the run
                    results[index] = DeleteResult(checked.source, success=False, error=str(exc))
                    failed = True
            if failed or calendar is None:
                continue
            others = [entry for entry in calendar
                      if entry.workout_id == workout_id and entry.scheduled_workout_id not in selected]
            definition = items[0][1].definition
            passo = (any(has_passo_marker(definition, token) for token in tokens.get(workout_id, ()))
                     and any(checked.source.scheduled_workout_id in passo_entries for _, checked in items))
            try:
                for entry in list(others):
                    if passo and entry.scheduled_workout_id in passo_entries:
                        self.unschedule_calendar_entry(entry)
                        others.remove(entry)
                gone = selected | (passo_entries if passo else set())
                if not others and not self.scheduled_elsewhere(workout_id, [e.date for e in calendar], gone):
                    try:
                        self.client.delete_workout(workout_id)
                    except Exception as exc:
                        if provider_http_status(exc) != 404:
                            raise
            except Exception as exc:  # noqa: BLE001 - reported per-workout, not fatal to the run
                for index, checked in items:
                    results[index] = DeleteResult(checked.source, success=False, error=str(exc))
        return results

    def scheduled_elsewhere(self, workout_id: int, days: list[date_type], removed: Set[int]) -> bool:
        """Read just before deleting a library workout, which takes every entry with it: the
        user may have scheduled it again since the calendar was last looked at."""
        return any(item.workout_id == workout_id and item.scheduled_workout_id not in removed
                   for item in self._calendar_around(days))

    def _calendar_around(self, days: list[date_type]) -> list[ScheduledWorkout]:
        """Every entry in the months of `days` and of the sync window."""
        start = _today() - timedelta(days=1)
        months = {(day.year, day.month)
                  for day in (*days, *(start + timedelta(days=n) for n in range(WINDOW_DAYS + 2)))}
        entries: list[ScheduledWorkout] = []
        for year, month in sorted(months):
            following = date_type(year + month // 12, month % 12 + 1, 1)
            entries += self.list_scheduled_workouts(date_type(year, month, 1), following - timedelta(days=1))
        return entries

    def reschedule_workout(
        self,
        workout: ScheduledWorkout,
        new_date: date_type,
        *,
        confirm_external_ids: list[int] | None = None,
        managed_tokens: Mapping[int, Set[str]] | None = None,
        track: Callable | None = None,
    ) -> RescheduleResult:
        """Move a verified calendar entry while keeping its library definition."""
        dates = {workout.scheduled_workout_id: new_date} if workout.date != new_date else None
        checked, = self._preflight_workouts([workout], confirm_external_ids, managed_tokens, move_dates=dates,
                                            ours=getattr(track, "ours", None))
        return self._move_verified_workout(workout, checked, new_date, track=track)

    def _move_verified_workout(
        self, workout: ScheduledWorkout, checked: _VerifiedCalendarChange, new_date: date_type,
        *, track: Callable | None = None,
    ) -> RescheduleResult:
        entry = checked.source
        if entry is None or entry.date == new_date:
            if settle := getattr(track, "settle", None):
                try:
                    settle(workout)
                except Exception:  # noqa: BLE001 - nothing was written; the next push looks again
                    logger.warning("Spostamento Garmin in sospeso non controllato", exc_info=True)
            return RescheduleResult(workout=entry or workout, success=True)
        # `track` records the move durably before the first write (see garmin_push.move_tracker).
        tracked = track(entry, checked.definition, new_date, checked.destination) if track else None
        try:
            if checked.destination is None:
                if tracked:
                    tracked.writing(self._entries_before_write(entry.workout_id, new_date))
                scheduled_id = self.schedule_calendar_entry(entry.workout_id, new_date, source=entry)
                if tracked:
                    tracked.scheduled(scheduled_id)
                if scheduled_id == entry.scheduled_workout_id:
                    if tracked:
                        tracked.moved(scheduled_id)
                    return RescheduleResult(workout=entry, success=True)
                self._scheduled_moves |= {(entry.scheduled_workout_id, scheduled_id)}
            else:
                scheduled_id = checked.destination.scheduled_workout_id
        except Exception as exc:
            if tracked:
                tracked.failed(exc)
            logger.warning("Pianificazione della nuova data Garmin non confermata", exc_info=True)
            return RescheduleResult(workout=entry, success=False,
                                    error="Garmin non ha confermato la nuova data. Riprova.")
        try:
            self.unschedule_calendar_entry(entry)
        except Exception:
            logger.warning("Rimozione della vecchia data Garmin non confermata", exc_info=True)
            return RescheduleResult(workout=entry, success=False,
                                    error="La nuova data è su Garmin. La rimozione della vecchia data non è confermata. Riprova.")
        if tracked:
            tracked.moved(scheduled_id)
        return RescheduleResult(workout=entry, success=True)

    def _entries_before_write(self, workout_id: int, day: date_type) -> list[int]:
        """The calendar IDs this workout already has on `day`, read just before scheduling it there."""
        try:
            entries = self.list_scheduled_workouts(day, day)
        except Exception as exc:
            exc.nothing_sent = True
            raise
        return [item.scheduled_workout_id for item in entries if item.workout_id == workout_id]

    def schedule_calendar_entry(self, workout_id: int, day: date_type, *, source: ScheduledWorkout | None = None) -> int:
        try:
            scheduled = self.client.schedule_workout(workout_id, day.isoformat())
        except Exception as exc:
            # Said here, about the write alone: a read that fails after it proves nothing.
            exc.nothing_sent = certainly_not_sent(exc)
            raise
        raw = (scheduled.get("workoutScheduleId") or scheduled.get("scheduleId") or scheduled.get("id")
               if isinstance(scheduled, dict) else None)
        # If Garmin reused the source ID, it must now point to the destination.
        if raw is not None and (source is None or int(raw) != source.scheduled_workout_id):
            return int(raw)
        entries = [item for item in self.list_scheduled_workouts(day, day) if item.workout_id == workout_id]
        if len(entries) != 1:
            raise GarminSyncError("Garmin non ha ancora confermato il calendario. Riprova.")
        return entries[0].scheduled_workout_id

    def unschedule_calendar_entry(self, entry: ScheduledWorkout) -> None:
        try:
            self.client.unschedule_workout(entry.scheduled_workout_id)
        except Exception as exc:
            if provider_http_status(exc) != 404:
                raise

    def update_calendar_workout(
        self, workout_id: int, session: TrainingSession, remote: dict, *, managed_token: str | None = None,
    ) -> None:
        payload = self.build_workout_payload(session)
        description = payload.get("description") or ""
        if managed_token:
            marker = passo_marker(managed_token)
            description = f"{marker}\n{description}" if description else marker
            payload["description"] = description
        if (remote.get("workoutName") != payload["workoutName"]
                or (remote.get("description") or "") != description
                or workout_fingerprint(remote) != workout_fingerprint(payload)):
            self.client.update_workout(workout_id, payload)


def _build_steps_payload(items: list[SessionStep], start_order: int) -> tuple[list[dict], int]:
    """Garmin step payloads for a session's steps, plus the next free `stepOrder`.

    Garmin numbers `stepOrder` continuously across the whole workout, a repeat group
    and its children alike (warmup 1, group 2, its two steps 3 and 4, cooldown 5), so
    the counter is threaded through rather than restarted per level.
    """
    payloads: list[dict] = []
    order = start_order
    for item in items:
        if isinstance(item, RepeatBlock):
            group_order, order = order, order + 1
            children, order = _build_steps_payload(list(item.steps), order)
            for child in children:
                # Marks each child as belonging to the group above it -- what Garmin
                # Connect's own payloads carry, and what makes the app show the steps
                # nested inside the repeat rather than after it.
                child["childStepId"] = 1
            payloads.append(
                {
                    "type": "RepeatGroupDTO",
                    "stepOrder": group_order,
                    "stepType": REPEAT_STEP_TYPE_PAYLOAD,
                    "numberOfIterations": item.reps,
                    "endCondition": ITERATIONS_CONDITION_PAYLOAD,
                    "endConditionValue": float(item.reps),
                    "smartRepeat": False,
                    "workoutSteps": children,
                }
            )
            continue
        payloads.append(_build_step_payload(item, order))
        order += 1
    return payloads, order


def _build_step_payload(step: Step, order: int) -> dict:
    payload = {
        "type": "ExecutableStepDTO",
        "stepOrder": order,
        "stepType": STEP_TYPE_PAYLOAD[step.type],
        "endCondition": CONDITION_TYPE_PAYLOAD[step.duration_type],
        "endConditionValue": (
            step.duration_value * 60
            if step.duration_type == "time"
            else step.duration_value
            if step.duration_type == "reps"
            else step.duration_value * 1000
        ),
        "targetType": NO_TARGET_PAYLOAD,
    }
    # A catalogue exercise: the watch shows its name and counts the sets. Shape copied
    # from a strength workout made in Garmin's own editor (docs/garmin-workouts.md).
    found = exercises.resolve(step.exercise) if step.exercise else None
    if found:
        payload["category"] = found.category
        payload["exerciseName"] = found.name
        payload["weightValue"] = -1.0
    # The step's note is what the watch shows on that step ("Trazioni · 6 ripetizioni"):
    # Garmin keeps it in the step's own `description`, as its editor does.
    if step.note:
        payload["description"] = step.note[:512]

    # Garmin takes a primary and a secondary target per step. Pace leads (set below),
    # then power, heart rate, cadence: the first one present is the primary, the next
    # the secondary -- "220-240 W at 85-95 rpm".
    bands = [
        (band, target)
        for band, target in (
            (step.target_power, POWER_TARGET_PAYLOAD),
            (step.target_hr, HEART_RATE_TARGET_PAYLOAD),
            (step.target_cadence, CADENCE_TARGET_PAYLOAD),
        )
        if band is not None
    ]
    slots = ["secondary"] if step.target_pace else ["primary", "secondary"]
    for (band, target), slot in zip(bands, slots):
        if slot == "primary":
            payload["targetType"] = target
            payload["targetValueOne"] = float(band.low)
            payload["targetValueTwo"] = float(band.high)
        else:
            payload["secondaryTargetType"] = target
            payload["secondaryTargetValueOne"] = float(band.low)
            payload["secondaryTargetValueTwo"] = float(band.high)
    if step.stroke in SWIM_STROKES:
        payload["strokeType"] = {"strokeTypeId": SWIM_STROKES[step.stroke], "strokeTypeKey": step.stroke, "displayOrder": SWIM_STROKES[step.stroke]}
    if step.equipment in SWIM_EQUIPMENT:
        payload["equipmentType"] = {"equipmentTypeId": SWIM_EQUIPMENT[step.equipment], "equipmentTypeKey": step.equipment, "displayOrder": SWIM_EQUIPMENT[step.equipment]}

    if step.target_pace:
        slower_mps, faster_mps = step.target_pace.as_speeds_mps()
        payload["targetType"] = PACE_TARGET_PAYLOAD
        # Garmin expects the bounds as speeds in m/s on the step itself, slower first.
        payload["targetValueOne"] = round(slower_mps, 7)
        payload["targetValueTwo"] = round(faster_mps, 7)

    return payload


# Reverse of the payload maps above, used to read a workout's step structure back off
# Garmin (get_workout_by_id) instead of only ever writing it -- see
# `GarminSync.get_workout_session`.
_STEP_TYPE_BY_ID = {v["stepTypeId"]: k for k, v in STEP_TYPE_PAYLOAD.items()}
_CONDITION_TYPE_BY_ID = {v["conditionTypeId"]: k for k, v in CONDITION_TYPE_PAYLOAD.items()}
_PACE_TARGET_TYPE_ID = PACE_TARGET_PAYLOAD["workoutTargetTypeId"]


def _parse_pace_target(raw_step: dict) -> PaceTarget | None:
    target_type = raw_step.get("targetType") or {}
    if target_type.get("workoutTargetTypeId") != _PACE_TARGET_TYPE_ID:
        return None
    slower_mps = raw_step.get("targetValueOne")
    faster_mps = raw_step.get("targetValueTwo")
    if not slower_mps or not faster_mps:
        return None
    return PaceTarget(slower_sec_per_km=round(1000 / slower_mps), faster_sec_per_km=round(1000 / faster_mps))


def _parse_band(raw_step: dict, target: dict) -> TargetRange | None:
    """A power, heart-rate or cadence band on a step read back from Garmin, whether it
    was the step's primary or secondary target."""
    for prefix in ("target", "secondaryTarget"):
        kind = raw_step.get(f"{prefix}Type") or {}
        if kind.get("workoutTargetTypeId") != target["workoutTargetTypeId"]:
            continue
        low, high = raw_step.get(f"{prefix}ValueOne"), raw_step.get(f"{prefix}ValueTwo")
        if low and high:
            return TargetRange(low=float(min(low, high)), high=float(max(low, high)))
    return None


def _parse_workout_step(raw_step: dict) -> Step | None:
    """None for a step this app has no way to represent (e.g. a "press lap button to
    end" step -- conditionTypeId 1 -- or a stepType/target kind outside `models`'s
    supported sets, both possible on a workout authored directly in Garmin Connect
    rather than by this tool). Skipped rather than raising, so one unsupported step
    doesn't blank out an otherwise-readable workout.
    """
    step_type = _STEP_TYPE_BY_ID.get((raw_step.get("stepType") or {}).get("stepTypeId"))
    duration_type = _CONDITION_TYPE_BY_ID.get((raw_step.get("endCondition") or {}).get("conditionTypeId"))
    value = raw_step.get("endConditionValue")
    if step_type is None or duration_type is None or value is None:
        return None
    duration_value = value / 60 if duration_type == "time" else value if duration_type == "reps" else value / 1000
    return Step(
        type=step_type, duration_type=duration_type, duration_value=duration_value,
        target_pace=_parse_pace_target(raw_step),
        note=(raw_step.get("description") or None),
        target_power=_parse_band(raw_step, POWER_TARGET_PAYLOAD),
        target_hr=_parse_band(raw_step, HEART_RATE_TARGET_PAYLOAD),
        target_cadence=_parse_band(raw_step, CADENCE_TARGET_PAYLOAD),
        stroke=((raw_step.get("strokeType") or {}).get("strokeTypeKey") if (raw_step.get("strokeType") or {}).get("strokeTypeKey") in SWIM_STROKES else None),
        equipment=((raw_step.get("equipmentType") or {}).get("equipmentTypeKey") if (raw_step.get("equipmentType") or {}).get("equipmentTypeKey") in SWIM_EQUIPMENT else None),
        exercise=(found.key if (found := exercises.from_garmin(raw_step.get("category"), raw_step.get("exerciseName"))) else None),
    )


def _parse_workout_steps(raw_steps: list[dict]) -> list[SessionStep]:
    """Reads Garmin's step tree back into this app's steps and `RepeatBlock`s.

    A `RepeatGroupDTO` (a repeated block, e.g. "5x400m") becomes a `RepeatBlock`, so a
    workout authored in Garmin Connect keeps its "5 ×" shape here instead of arriving
    as five look-alike steps. Nesting is the one thing that doesn't survive: a group
    inside a group is expanded into its parent's steps, since `RepeatBlock` is a
    single level deep by design.

    A workout written out *flat* -- six identical interval/recovery pairs one after the
    other, no group around them, which is what Garmin Connect produces when the loop is
    typed step by step -- describes the same block, so it is read back as one (see
    `_fold_repeated_steps`).
    """
    return _fold_repeated_steps(_parse_raw_steps(raw_steps))


def _parse_raw_steps(raw_steps: list[dict]) -> list[SessionStep]:
    """`_parse_workout_steps` without the flat-repetition folding -- the tree walk on its
    own, so recursing into a group doesn't re-fold children that are about to be
    flattened anyway."""
    items: list[SessionStep] = []
    for raw in raw_steps:
        if raw.get("type") == "RepeatGroupDTO":
            children = flatten_steps(_parse_raw_steps(raw.get("workoutSteps") or []))
            reps = int(raw.get("numberOfIterations") or 1)
            if not children:
                continue
            # A group that runs once is only noise in the UI -- keep its steps inline.
            if reps <= 1:
                items.extend(children)
            else:
                items.append(RepeatBlock(reps=reps, steps=children))
            continue
        step = _parse_workout_step(raw)
        if step is not None:
            items.append(step)
    return items


def _repeated_pattern_at(items: list[SessionStep], start: int) -> tuple[int, int] | None:
    """(pattern length, repetitions) for the run of back-to-back identical steps
    starting at `start`, or None if what starts there doesn't repeat.

    The *shortest* repeating pattern wins, so "1000m, rec, 1000m, rec, ..." is read as
    the pair repeated rather than as one long stretch that happens to occur twice --
    the tightest loop is the one the athlete actually runs.

    Only plain steps are considered: a `RepeatBlock` inside the pattern would mean a
    nested group, which `RepeatBlock` doesn't model.
    """
    remaining = len(items) - start
    for length in range(1, remaining // 2 + 1):
        pattern = items[start : start + length]
        if isinstance(pattern[-1], RepeatBlock):
            return None  # a longer pattern would contain it too
        reps = 1
        while items[start + reps * length : start + (reps + 1) * length] == pattern:
            reps += 1
        if reps >= MIN_REPETITIONS:
            # Past Garmin's cap the run is folded in chunks of 99 rather than left flat;
            # the leftovers come back around on the caller's next pass.
            return length, min(reps, MAX_REPETITIONS)
    return None


def _fold_repeated_steps(items: list[SessionStep]) -> list[SessionStep]:
    """Runs of identical consecutive steps collapsed into the `RepeatBlock` they spell
    out, leaving everything else -- blocks Garmin already grouped, one-off steps, an
    odd trailing interval whose recovery was left off -- exactly as it came in."""
    folded: list[SessionStep] = []
    i = 0
    while i < len(items):
        item = items[i]
        if isinstance(item, RepeatBlock):
            folded.append(item)
            i += 1
            continue
        match = _repeated_pattern_at(items, i)
        if match is None:
            folded.append(item)
            i += 1
            continue
        length, reps = match
        folded.append(RepeatBlock(reps=reps, steps=list(items[i : i + length])))
        i += length * reps
    return folded


def _extract_calendar_items(data: dict) -> list[dict]:
    if not isinstance(data, dict):
        return []
    for key in ("calendarItems", "items", "workouts"):
        items = data.get(key)
        if isinstance(items, list):
            return items
    return []


def _parse_calendar_item(item: dict) -> ScheduledWorkout | None:
    if not isinstance(item, dict):
        return None
    if str(item.get("itemType", "workout")).lower() != "workout":
        return None

    scheduled_id = item.get("id") or item.get("scheduleId") or item.get("itemId")
    workout_id = item.get("workoutId")
    raw_date = item.get("date")
    title = item.get("title") or item.get("workoutName") or ""
    # Garmin returns the sport as a flat "sportTypeKey" on calendar items; the other
    # spellings are kept only as fallbacks in case the response shape varies.
    raw_sport = item.get("sport")
    sport_key = (
        item.get("sportTypeKey")
        or (raw_sport.get("sportName") if isinstance(raw_sport, dict) else raw_sport)
        or item.get("sportType")
    )

    if scheduled_id is None or workout_id is None or raw_date is None:
        return None

    try:
        parsed_date = datetime.strptime(str(raw_date)[:10], "%Y-%m-%d").date()
    except ValueError:
        return None

    return ScheduledWorkout(
        scheduled_workout_id=int(scheduled_id),
        workout_id=int(workout_id),
        date=parsed_date,
        sport=str(sport_key or "other"),
        title=str(title),
    )


def _parse_activity_item(item: dict) -> CompletedActivity | None:
    if not isinstance(item, dict):
        return None

    activity_id = item.get("activityId")
    raw_start = item.get("startTimeLocal")
    if activity_id is None or raw_start is None:
        return None

    try:
        parsed_date = datetime.strptime(str(raw_start)[:10], "%Y-%m-%d").date()
    except ValueError:
        return None

    activity_type = item.get("activityType")
    sport_key = activity_type.get("typeKey") if isinstance(activity_type, dict) else None

    distance_m = item.get("distance")
    duration_s = item.get("duration")

    return CompletedActivity(
        activity_id=int(activity_id),
        date=parsed_date,
        sport=str(sport_key or "other"),
        title=str(item.get("activityName") or ""),
        distance_km=round(distance_m / 1000, 2) if isinstance(distance_m, (int, float)) else None,
        duration_min=round(duration_s / 60, 1) if isinstance(duration_s, (int, float)) else None,
        start_time=_parse_gmt(item.get("startTimeGMT")),
        avg_hr=_whole(item.get("averageHR")),
        max_hr=_whole(item.get("maxHR")),
        avg_cadence=_number(item.get("averageRunningCadenceInStepsPerMinute")),
        avg_power=_number(item.get("avgPower")),
        elevation_gain=_number(item.get("elevationGain")),
        calories=_number(item.get("calories")),
        workout_id=_whole(item.get("workoutId")),
    )


def _parse_gmt(raw: object) -> datetime | None:
    """Garmin's `startTimeGMT` ("2026-09-24 17:26:47") as an aware UTC datetime. UTC, not
    local: it is what gets compared against Strava's start time to spot the same workout
    recorded twice, and two local clocks are not guaranteed to agree."""
    if not raw:
        return None
    try:
        return datetime.strptime(str(raw)[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _number(value: object) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _whole(value: object) -> int | None:
    number = _number(value)
    return round(number) if number is not None else None


# Garmin metric key -> the channel name the stored history uses (Strava's).
_DETAIL_CHANNELS = {
    "directHeartRate": "heartrate",
    "directSpeed": "velocity_smooth",
    "sumDuration": "time",
    # Steps per minute, both legs: what the cadence-lock check compares heart rate with.
    "directDoubleCadence": "cadence",
    "sumDistance": "distance",
    "directElevation": "altitude",
}


# The fields a paired sensor's type can sit under in `metadataDTO.sensors`: ANT+ and
# Bluetooth report it separately.
_SENSOR_TYPE_FIELDS = ("antplusDeviceType", "bleDeviceType", "sensorType", "localDeviceType")


def parse_hr_source(summary: object) -> str | None:
    """`chest_strap` when an external heart-rate sensor was paired, `wrist` when the
    activity lists its sensors and none of them is one, None when it cannot be told.

    The summary payload is undocumented. A sensor list that is missing altogether is
    None, not `wrist`: guessing the optical sensor would put a strap-recorded run on the
    wrong side of the very comparison this is for.
    """
    if not isinstance(summary, dict):
        return None
    metadata = summary.get("metadataDTO")
    sensors = metadata.get("sensors") if isinstance(metadata, dict) else None
    if not isinstance(sensors, list):
        return None
    for sensor in sensors:
        if not isinstance(sensor, dict):
            continue
        kinds = " ".join(str(sensor.get(field) or "") for field in _SENSOR_TYPE_FIELDS).upper()
        if "HEART_RATE" in kinds and "WRIST" not in kinds:
            return "chest_strap"
    return "wrist"


def parse_activity_streams(details: object) -> dict[str, list] | None:
    """`get_activity_details`' payload as `{heartrate, velocity_smooth, time}` lists.

    The payload is undocumented: `metricDescriptors` says which position in each sample's
    `metrics` array holds which metric, and the order differs between activities. So the
    positions are always looked up, never assumed. Anything unrecognised is `None` --
    an activity stored without a stream is a gap; one stored with the wrong stream is a
    wrong number on every screen that reads it.
    """
    if not isinstance(details, dict):
        return None
    descriptors = details.get("metricDescriptors")
    samples = details.get("activityDetailMetrics")
    if not isinstance(descriptors, list) or not isinstance(samples, list) or not samples:
        return None

    index: dict[str, int] = {}
    for descriptor in descriptors:
        if isinstance(descriptor, dict) and descriptor.get("key") in _DETAIL_CHANNELS:
            position = descriptor.get("metricsIndex")
            if isinstance(position, int):
                index[_DETAIL_CHANNELS[descriptor["key"]]] = position

    timestamp_index = next(
        (
            d.get("metricsIndex")
            for d in descriptors
            if isinstance(d, dict) and d.get("key") == "directTimestamp"
        ),
        None,
    )
    if "heartrate" not in index or ("time" not in index and timestamp_index is None):
        return None

    streams: dict[str, list] = {channel: [] for channel in (*index, "time")}
    first_timestamp: float | None = None
    for sample in samples:
        metrics = sample.get("metrics") if isinstance(sample, dict) else None
        if not isinstance(metrics, list):
            return None
        for channel, position in index.items():
            if channel == "time":
                continue
            value = metrics[position] if position < len(metrics) else None
            streams[channel].append(value if isinstance(value, (int, float)) else None)

        if "time" in index:
            value = metrics[index["time"]] if index["time"] < len(metrics) else None
        else:
            # No elapsed-duration channel: fall back on the wall clock, in milliseconds,
            # relative to the first sample. Pauses then count as time, which is what
            # Strava's own `time` channel does too.
            stamp = metrics[timestamp_index] if timestamp_index < len(metrics) else None
            if isinstance(stamp, (int, float)) and first_timestamp is None:
                first_timestamp = stamp
            value = (stamp - first_timestamp) / 1000 if isinstance(stamp, (int, float)) else None
        streams["time"].append(value if isinstance(value, (int, float)) else None)

    if not any(value is not None for value in streams["heartrate"]):
        return None
    return streams
