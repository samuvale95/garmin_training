"""Real Strava OAuth connection, activity matching, and shoe-wear tracking.

Mirrors `garmin_sync.py`'s shape on purpose: a local-file tokenstore, a thin wrapper
class instantiated fresh per request, and no server-side database. Strava tokens
never leave this process -- the frontend only ever sees connection status and
already-shaped activity/shoe data.

Scope requested is read-only (`activity:read_all,profile:read_all`): this module
never writes to Strava. "Retiring" a shoe is a local flag layered on top of Strava's
own (read-only, from this app's perspective) gear list.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date as date_type
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

from .models import (
    TrainingSession,
    avg_pace_sec_per_km,
    flatten_steps,
    session_fallback_pace,
    step_distance_km,
)

DEFAULT_TOKENSTORE_PATH = str(Path.home() / ".garmin_training_strava_tokens.json")
# Retired-shoe flags live in their own file, *not* in the tokenstore: the tokenstore is
# deleted on disconnect, on a failed refresh and on any 401, which used to silently
# resurrect every shoe the user had retired.
DEFAULT_SHOESTORE_PATH = str(Path.home() / ".garmin_training_strava_shoes.json")

STRAVA_AUTHORIZE_URL = "https://www.strava.com/oauth/authorize"
STRAVA_TOKEN_URL = "https://www.strava.com/oauth/token"
STRAVA_DEAUTHORIZE_URL = "https://www.strava.com/oauth/deauthorize"

# Strava's maximum page size for the activity list.
STRAVA_PAGE_SIZE = 200
logger = logging.getLogger(__name__)

STRAVA_API_BASE = "https://www.strava.com/api/v3"
STRAVA_SCOPE = "activity:read_all,profile:read_all"

WEAR_THRESHOLD_KM = 700
RECENT_WINDOW_DAYS = 56  # 8 weeks, used for the "estimated time to exhaustion" figure

# Independent Strava reads go out concurrently, a few at a time (Strava's own rate
# limit is per-app, so a wide fan-out is not free either).
MAX_PARALLEL_READS = 6

# A bare `httpx.get`/`httpx.post` opens a fresh connection (and pays a full TLS
# handshake) on every call -- the same problem `garmin_sync.py`'s
# `_pooled_api_session` exists to fix for Garmin. `shoe_wear()` alone fires one
# `/athlete` read, a paged `/athlete/activities` read and up to `MAX_PARALLEL_READS`
# concurrent `/gear/{id}` reads; without a shared pool each of those pays its own
# handshake even though they run on the same host seconds apart. `httpx.Client` is
# thread-safe, so the pool is shared across the `ThreadPoolExecutor` workers too.
_SHARED_HTTP_CLIENT = httpx.Client(
    limits=httpx.Limits(max_connections=20, max_keepalive_connections=20),
    timeout=10,
)

# Strava's `type`/`sport_type` values, mapped onto this app's sport vocabulary
# (training_plan.models.SUPPORTED_SPORTS). Unrecognized Strava types fall back to
# "other", which is treated as compatible with any planned sport (design.md decision
# #3 -- matching is best-effort, not a strict enum equality check).
STRAVA_SPORT_TO_OURS = {
    "Run": "running",
    "TrailRun": "running",
    "VirtualRun": "running",
    "Ride": "cycling",
    "VirtualRide": "cycling",
    "MountainBikeRide": "cycling",
    "GravelRide": "cycling",
    "EBikeRide": "cycling",
    "Swim": "swimming",
    "WeightTraining": "strength_training",
    "Workout": "strength_training",
    "Crossfit": "strength_training",
}


class StravaAuthError(Exception):
    """Raised when Strava isn't connected, or a token/refresh/API call fails."""


class StravaUnavailableError(StravaAuthError):
    """Strava is unconfigured or failed to serve an authenticated request."""


class StravaRateLimitError(StravaAuthError):
    """Strava answered 429. A subclass so every existing handler still maps it; the
    backfill catches it on its own to stop the run instead of spending the rest of the
    quarter-hour window on requests that will all fail the same way."""


@dataclass
class StravaActivityMatch:
    activity_id: int
    title: str
    distance_km: float | None
    duration_min: float | None
    avg_pace_sec_per_km: float | None
    average_heartrate: float | None
    max_heartrate: float | None
    elevation_gain_m: float | None
    felt_note: str | None
    gear_id: str | None
    gear_name: str | None


@dataclass
class ShoeWear:
    id: str
    name: str
    distance_km: float
    wear_percent: float
    weeks_remaining: int | None
    retired: bool


def _now() -> int:
    return int(time.time())


# Strava invalidates a refresh token the moment it is used, so two requests refreshing
# at the same time can leave the *stored* token dead and force a spurious "reconnect
# from Settings". One process-wide lock around read-refresh-write makes the sequence
# atomic; concurrent requests now either reuse the token the winner wrote or wait for it.
_token_lock = threading.Lock()


def _write_json_atomically(path: Path, payload: dict) -> None:
    """Write via a temp file + `os.replace`, so a crash or a concurrent reader never
    sees a half-written token/shoe file (a truncated JSON read as `{}` looks exactly
    like "not connected")."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(payload))
    os.replace(tmp, path)


class StravaSync:
    """Thin wrapper around Strava's REST API for OAuth, activities, and gear."""

    def __init__(
        self,
        client_id: str | None = None,
        client_secret: str | None = None,
        redirect_uri: str | None = None,
        tokenstore: str | None = None,
        shoestore: str | None = None,
    ):
        self._client_id = client_id or os.getenv("STRAVA_CLIENT_ID")
        self._client_secret = client_secret or os.getenv("STRAVA_CLIENT_SECRET")
        self._redirect_uri = redirect_uri or os.getenv("STRAVA_REDIRECT_URI")
        self._tokenstore = Path(tokenstore or os.getenv("STRAVA_TOKENSTORE", DEFAULT_TOKENSTORE_PATH))
        self._shoestore = Path(shoestore or os.getenv("STRAVA_SHOESTORE", DEFAULT_SHOESTORE_PATH))
        self._synced = False

    # ---- token storage -------------------------------------------------------------------

    def _read_tokens(self) -> dict:
        try:
            return json.loads(self._tokenstore.read_text())
        except (OSError, ValueError):
            return {}

    def _write_tokens(self, tokens: dict) -> None:
        _write_json_atomically(self._tokenstore, tokens)

    def _flag_reconnect(self) -> None:
        """Strava refused this authorization. The tokens are kept: a wrong app secret on
        one server looks the same, and must not disconnect anyone for good."""
        tokens = self._read_tokens()
        if tokens:
            tokens["needs_reconnect"] = True
            self._write_tokens(tokens)

    def _mark_synced(self) -> None:
        """A read succeeded: remember when, and drop an earlier refusal. Once per instance."""
        with _token_lock:
            if self._synced:
                return
            tokens = self._read_tokens()
            if tokens:
                tokens.pop("needs_reconnect", None)
                tokens["last_sync_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
                self._write_tokens(tokens)
            self._synced = True

    def _require_client_credentials(self) -> None:
        if not self._client_id or not self._client_secret:
            # The variable names are for whoever runs the server, never for the client.
            logger.warning("STRAVA_CLIENT_ID e STRAVA_CLIENT_SECRET non configurati")
            raise StravaUnavailableError("Collegamento Strava non configurato su questo server.")

    # ---- OAuth -----------------------------------------------------------------------------

    def authorize_url(self, *, state: str | None = None) -> str:
        self._require_client_credentials()
        if not self._redirect_uri:
            logger.warning("STRAVA_REDIRECT_URI non configurato")
            raise StravaUnavailableError("Collegamento Strava non configurato su questo server.")
        params = httpx.QueryParams(
            {
                "client_id": self._client_id,
                "redirect_uri": self._redirect_uri,
                "response_type": "code",
                "approval_prompt": "auto",
                "scope": STRAVA_SCOPE,
            }
        )
        if state is not None:
            params = params.set("state", state)
        return f"{STRAVA_AUTHORIZE_URL}?{params}"

    def exchange_code(self, code: str) -> None:
        self._require_client_credentials()
        response = _SHARED_HTTP_CLIENT.post(
            STRAVA_TOKEN_URL,
            data={
                "client_id": self._client_id,
                "client_secret": self._client_secret,
                "code": code,
                "grant_type": "authorization_code",
            },
        )
        if response.status_code == 429:
            raise StravaRateLimitError("Strava rate limit reached.")
        if response.status_code != 200:
            raise StravaAuthError("Strava authorization failed.")
        # A new authorization, possibly of another athlete: the old read time is not its own.
        previous = self._read_tokens()
        if previous.pop("last_sync_at", None) is not None:
            self._write_tokens(previous)
        self._store_token_response(response.json())

    def _store_token_response(self, data: dict) -> None:
        existing = self._read_tokens()
        existing.pop("needs_reconnect", None)
        existing.update(
            {
                "access_token": data["access_token"],
                "refresh_token": data["refresh_token"],
                "expires_at": data["expires_at"],
                "athlete_id": (data.get("athlete") or {}).get("id", existing.get("athlete_id")),
            }
        )
        self._write_tokens(existing)

    def connection_status(self) -> dict:
        """Report whether a usable (or refreshable) token exists -- no network call.

        A Strava refresh token is effectively long-lived (invalidated only by explicit
        revocation), so its presence is treated as "connected" until Strava refuses it.
        """
        tokens = self._read_tokens()
        needs_reconnect = bool(tokens.get("needs_reconnect"))
        return {
            "connected": bool(tokens.get("refresh_token")) and not needs_reconnect,
            "needs_reconnect": needs_reconnect,
            "last_sync_at": tokens.get("last_sync_at"),
        }

    def disconnect(self) -> None:
        tokens = self._read_tokens()
        access_token = tokens.get("access_token")
        if access_token:
            try:
                _SHARED_HTTP_CLIENT.post(STRAVA_DEAUTHORIZE_URL, params={"access_token": access_token}, timeout=5)
            except httpx.HTTPError:
                pass  # best-effort remote revocation; local removal below is what matters
        self._tokenstore.unlink(missing_ok=True)

    def _ensure_fresh_access_token(self) -> str:
        self._require_client_credentials()
        tokens = self._read_tokens()
        if not tokens.get("refresh_token"):
            raise StravaAuthError("Strava is not connected.")

        if tokens.get("expires_at", 0) > _now() + 60:
            return tokens["access_token"]

        with _token_lock:
            # Re-read inside the lock: another request may have refreshed while we
            # waited, in which case its token is the only valid one (ours is now
            # revoked by Strava) and spending a second refresh would revoke theirs.
            tokens = self._read_tokens()
            if not tokens.get("refresh_token"):
                raise StravaAuthError("Strava is not connected.")
            if tokens.get("expires_at", 0) > _now() + 60:
                return tokens["access_token"]

            response = _SHARED_HTTP_CLIENT.post(
                STRAVA_TOKEN_URL,
                data={
                    "client_id": self._client_id,
                    "client_secret": self._client_secret,
                    "grant_type": "refresh_token",
                    "refresh_token": tokens["refresh_token"],
                },
            )
            if response.status_code == 429:
                raise StravaRateLimitError("Strava rate limit reached.")
            if response.status_code in (400, 401):
                self._flag_reconnect()
                raise StravaAuthError("Strava authorization expired; reconnect from Settings.")
            if response.status_code != 200:
                raise StravaUnavailableError(f"Strava token refresh failed ({response.status_code}).")
            self._store_token_response(response.json())
            return self._read_tokens()["access_token"]

    def _get(self, path: str, params: dict | None = None) -> httpx.Response:
        access_token = self._ensure_fresh_access_token()
        response = _SHARED_HTTP_CLIENT.get(
            f"{STRAVA_API_BASE}{path}",
            params=params,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if response.status_code == 401:
            with _token_lock:
                self._flag_reconnect()
            raise StravaAuthError("Strava authorization expired; reconnect from Settings.")
        if response.status_code == 429:
            raise StravaRateLimitError(f"Strava rate limit reached ({path})")
        if response.status_code != 200:
            raise StravaUnavailableError(f"Strava API error ({response.status_code}).")
        self._mark_synced()
        return response

    # ---- activities ------------------------------------------------------------------------

    def list_activities(self, start: date_type, end: date_type) -> list[dict]:
        after = int(datetime.combine(start, datetime.min.time(), tzinfo=timezone.utc).timestamp())
        before = int(
            datetime.combine(end + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc).timestamp()
        )
        # Paged: Strava returns at most `per_page` activities per call, and a two-year window
        # is several pages. Reading only the first one silently capped the history at 200.
        activities: list[dict] = []
        page = 1
        while True:
            batch = self._get(
                "/athlete/activities",
                params={"after": after, "before": before, "per_page": STRAVA_PAGE_SIZE, "page": page},
            ).json()
            activities.extend(batch)
            if len(batch) < STRAVA_PAGE_SIZE:
                return activities
            page += 1

    def get_activity_detail(self, activity_id: int) -> dict:
        return self._get(f"/activities/{activity_id}").json()

    # Channels worth asking for. `time` is not optional despite looking like it: Strava
    # records at "smart" intervals that stretch when nothing changes, so without the time
    # axis every other channel is a list of samples with no idea how long each one lasted
    # -- and a time-in-zone computed from that systematically under-weights the steady
    # parts of a run (see `intensity.time_in_zone`).
    STREAM_KEYS = ("time", "heartrate", "velocity_smooth", "cadence", "watts", "altitude")

    def get_activity_streams(self, activity_id: int, keys: tuple[str, ...] | None = None) -> dict[str, list]:
        """One activity's raw channels, as `{channel: [samples]}`.

        This is the endpoint the whole execution analysis rests on, and the one thing
        neither Garmin's summaries nor Strava's own screens will tell you: an average
        heart rate of 150 is equally consistent with an hour of steady aerobic running
        and with half an hour easy followed by half an hour hard. Only the stream
        separates them.

        Returns `{}` rather than raising when the activity has no streams at all -- a
        manually-entered activity, or one recorded by a phone with no strap. The caller
        has a "nothing to read here" state and an exception would cost it the whole
        screen for one unreadable session.
        """
        wanted = keys or self.STREAM_KEYS
        try:
            payload = self._get(
                f"/activities/{activity_id}/streams",
                params={"keys": ",".join(wanted), "key_by_type": "true"},
            ).json()
        except StravaAuthError:
            # A 404 here means "this activity has no streams", which Strava reports the
            # same way as a missing activity. Not a failure worth propagating: an
            # authorization problem will resurface on the next call that needs one.
            logger.warning("no streams for activity %s, degrading to no analysis", activity_id, exc_info=True)
            return {}

        if not isinstance(payload, dict):
            return {}
        return {
            channel: content["data"]
            for channel, content in payload.items()
            if isinstance(content, dict) and isinstance(content.get("data"), list)
        }

    def find_activity_match(self, session: TrainingSession) -> dict:
        """Best-effort match of one Strava activity to a planned session -- a single-
        session case of `find_activity_matches_for_range`.
        """
        return self.find_activity_matches_for_range([session])[session.date.isoformat()]

    def find_activity_matches_for_range(self, sessions: list[TrainingSession]) -> dict[str, dict]:
        """Best-effort match of a Strava activity to each of `sessions`, per design.md
        decision #3: same date, sport-compatible, and (when more than one candidate
        exists) closest in duration to the planned session. Keyed by each session's own
        ISO date. Fetches the whole date range in one `list_activities` call (instead
        of one per session) and only calls `get_activity_detail` for days that actually
        have a candidate, so a week view costs a handful of Strava calls, not one pair
        per visible day.
        """
        if not sessions:
            return {}

        dates = [s.date for s in sessions]
        range_start, range_end = min(dates), max(dates)
        activities = self.list_activities(range_start, range_end)

        by_date: dict[date_type, list[dict]] = {}
        if range_start == range_end:
            # A single-day range is already exactly what `list_activities` filtered
            # server-side -- no need to also bucket by each activity's own date field.
            by_date[range_start] = activities
        else:
            for activity in activities:
                start = activity.get("start_date_local") or activity.get("start_date")
                if not start:
                    continue
                activity_date = datetime.fromisoformat(start.replace("Z", "+00:00")).date()
                by_date.setdefault(activity_date, []).append(activity)

        # One `get_activity_detail` per matched day, issued concurrently: a week with
        # six matched sessions used to mean six serial Strava round-trips after the
        # single list call, which dominated this endpoint.
        with ThreadPoolExecutor(max_workers=MAX_PARALLEL_READS) as pool:
            calls = []
            for session in sessions:
                candidates = [
                    a for a in by_date.get(session.date, []) if _sport_compatible(a.get("type"), a.get("sport_type"), session.sport)
                ]
                calls.append((session.date.isoformat(), pool.submit(self._build_match, session, candidates)))
            matches: dict[str, dict] = {}
            for key, call in calls:
                # One answer per day: a session with no match does not hide another's.
                if not matches.get(key, {}).get("matched"):
                    matches[key] = call.result()
            return matches

    def _build_match(self, session: TrainingSession, candidates: list[dict]) -> dict:
        planned_distance_km, planned_duration_min, planned_pace_sec_per_km = _planned_summary(session)

        if not candidates:
            return {"matched": False}

        if planned_duration_min:
            candidates = sorted(candidates, key=lambda a: abs((a.get("moving_time", 0) / 60) - planned_duration_min))
        best_id = candidates[0].get("id")
        if best_id is None:
            return {"matched": False}

        detail = self.get_activity_detail(best_id)
        distance_km = round(detail["distance"] / 1000, 2) if detail.get("distance") else None
        duration_min = round(detail["moving_time"] / 60, 1) if detail.get("moving_time") else None
        avg_pace = (
            round((detail["moving_time"] / (detail["distance"] / 1000)), 1)
            if detail.get("distance") and detail.get("moving_time")
            else None
        )
        gear = detail.get("gear") or {}

        plan_note = _plan_note(
            planned_pace_sec_per_km=planned_pace_sec_per_km,
            actual_pace_sec_per_km=avg_pace,
            average_heartrate=detail.get("average_heartrate"),
        )

        from .history import sport_family
        from .programs import _plan_family

        return {
            "matched": True,
            # The recording's own: a gym one goes to the day's strength session first.
            "family": sport_family(detail.get("sport_type") or detail.get("type"))
            if detail.get("sport_type") or detail.get("type") else _plan_family(session.sport),
            "activity_id": detail.get("id", best_id),
            "title": detail.get("name"),
            "distance_km": distance_km,
            "duration_min": duration_min,
            "avg_pace_sec_per_km": avg_pace,
            "planned_distance_km": planned_distance_km,
            "planned_pace_sec_per_km": planned_pace_sec_per_km,
            "average_heartrate": detail.get("average_heartrate"),
            "max_heartrate": detail.get("max_heartrate"),
            "elevation_gain_m": detail.get("total_elevation_gain"),
            "felt_note": detail.get("description") or None,
            "plan_note": plan_note,
            "gear_id": gear.get("id") or detail.get("gear_id"),
            "gear_name": gear.get("name"),
        }

    # ---- shoe wear ---------------------------------------------------------------------------

    def _retired_gear_ids(self) -> set[str]:
        """Locally-retired gear ids, from the shoestore -- falling back once to the
        tokenstore, where they used to live, so flags set by an older version survive.
        """
        try:
            stored = json.loads(self._shoestore.read_text())
        except (OSError, ValueError):
            stored = None
        if isinstance(stored, dict):
            return set(stored.get("retired_gear_ids", []))
        return set(self._read_tokens().get("retired_gear_ids", []))

    def retire_shoe(self, gear_id: str) -> None:
        retired = self._retired_gear_ids()
        retired.add(gear_id)
        _write_json_atomically(self._shoestore, {"retired_gear_ids": sorted(retired)})

    def unretire_shoe(self, gear_id: str) -> None:
        retired = self._retired_gear_ids()
        retired.discard(gear_id)
        _write_json_atomically(self._shoestore, {"retired_gear_ids": sorted(retired)})

    def athlete_profile(self) -> dict:
        """Display name + avatar URL of the connected athlete, for the app's avatar.

        Strava hands back a placeholder path (`avatar/athlete/large.png`) rather than a
        URL for accounts with no photo, so anything that isn't an absolute URL degrades
        to `None` and lets the caller fall back.
        """
        athlete = self._get("/athlete").json()
        name = " ".join(
            part.strip() for part in (athlete.get("firstname"), athlete.get("lastname")) if part
        ).strip()
        image_url = athlete.get("profile") or athlete.get("profile_medium")
        if not isinstance(image_url, str) or not image_url.startswith("http"):
            image_url = None
        return {"name": name or None, "image_url": image_url}

    def shoe_wear(self) -> list[dict]:
        athlete = self._get("/athlete").json()
        shoes = athlete.get("shoes") or []
        if not shoes:
            return []

        window_start = date_type.today() - timedelta(days=RECENT_WINDOW_DAYS)
        recent = self.list_activities(window_start, date_type.today())
        recent_km_by_gear: dict[str, float] = {}
        for activity in recent:
            gear_id = activity.get("gear_id")
            if not gear_id or not activity.get("distance"):
                continue
            recent_km_by_gear[gear_id] = recent_km_by_gear.get(gear_id, 0.0) + activity["distance"] / 1000

        retired_ids = self._retired_gear_ids()
        # One `/gear/{id}` per shoe, concurrently rather than in series.
        with ThreadPoolExecutor(max_workers=MAX_PARALLEL_READS) as pool:
            gear_calls = [pool.submit(self._get, f"/gear/{shoe['id']}") for shoe in shoes]
            details = [call.result().json() for call in gear_calls]

        results = []
        for shoe, detail in zip(shoes, details):
            gear_id = shoe["id"]
            distance_km = round(detail.get("distance", 0) / 1000, 1)
            weekly_km = recent_km_by_gear.get(gear_id, 0.0) / (RECENT_WINDOW_DAYS / 7)
            remaining_km = WEAR_THRESHOLD_KM - distance_km
            weeks_remaining = (
                max(0, round(remaining_km / weekly_km)) if weekly_km > 0 else None
            )
            results.append(
                {
                    "id": gear_id,
                    "name": detail.get("name") or shoe.get("name") or gear_id,
                    "distance_km": distance_km,
                    "wear_percent": round((distance_km / WEAR_THRESHOLD_KM) * 100, 1),
                    "weeks_remaining": weeks_remaining,
                    "retired": bool(detail.get("retired")) or gear_id in retired_ids,
                }
            )
        return results


def _sport_compatible(strava_type: str | None, strava_sport_type: str | None, planned_sport: str) -> bool:
    """A sport family that does the planned session: the rule a stored activity follows,
    and the name the import keeps (`sport_type` first: `type` calls a Yoga "Workout")."""
    from .history import sport_family
    from .programs import ALSO_DONE_BY, _plan_family

    planned = _plan_family(planned_sport)
    return sport_family(strava_sport_type or strava_type) in (planned, ALSO_DONE_BY.get(planned))


def _planned_summary(session: TrainingSession) -> tuple[float | None, float | None, float | None]:
    """Planned (distance_km, duration_min, avg_pace_sec_per_km) derived from the
    session's own steps -- there is no separately-stored "planned totals" field, so
    this mirrors what the frontend's `sessionDistanceKm`/step helpers already do.
    """
    # Flattened first: a "6 ×" block is six times the work, and totals that counted it
    # once would under-report every interval session the moment blocks are used.
    steps = flatten_steps(session.steps)
    fallback_pace = session_fallback_pace(steps)
    distance_km = sum(step_distance_km(step, fallback_pace) for step in steps)
    # Deliberately only the time-based steps: this figure is compared against a Strava
    # activity's *moving* time, and a distance step converted through its target pace
    # would be planned time dressed up as measured time. `session_duration_minutes`
    # converts both, for fuelling, where minutes on the feet is the whole question.
    duration_min = sum(step.duration_value for step in steps if step.duration_type == "time")
    pace_samples = [avg_pace_sec_per_km(step.target_pace) for step in steps if step.target_pace]
    avg_pace = sum(pace_samples) / len(pace_samples) if pace_samples else None
    return (
        round(distance_km, 2) if distance_km else None,
        round(duration_min, 1) if duration_min else None,
        round(avg_pace, 1) if avg_pace else None,
    )


def _plan_note(
    planned_pace_sec_per_km: float | None, actual_pace_sec_per_km: float | None, average_heartrate: float | None
) -> str | None:
    """A short, plain-language note on how the plan should react to this activity --
    a simple first-pass heuristic (design.md's open question), same spirit as
    `body_insights.py`'s generated readiness/conflict messages: server-computed text,
    not a client-side template.
    """
    if planned_pace_sec_per_km is None or actual_pace_sec_per_km is None:
        return None

    delta = actual_pace_sec_per_km - planned_pace_sec_per_km  # positive = slower than planned
    slower_and_strained = delta > 5 and average_heartrate is not None and average_heartrate > 150

    if slower_and_strained:
        return "Passo un filo più lento col battito più alto: la prossima ripetuta la ammorbidisco di 5\"/km."
    if delta > 10:
        return "Più lento del previsto. Nessun cambio per ora, ma tienilo d'occhio nella prossima seduta simile."
    if delta < -10:
        return "Più veloce del previsto: il piano resta com'è, ottimo segnale."
    return "In linea con quanto pianificato."
