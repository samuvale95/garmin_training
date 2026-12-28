"""The one-time job that gives this app a past.

Everything interesting the app could say -- am I getting fitter, do my easy days stay
easy, what did I eat before the sessions that went well -- is a question about a series,
and the series has to be fetched once before it exists. That is what this does.

It is written around one constraint, which dominates every other design decision here:
**Garmin rate-limits by IP, undocumented, and this codebase already carries cooldown
machinery because that limit has been met.** The wellness endpoints are per-day -- one
call per metric per date -- so two years is several thousand requests, and the difference
between a job that finishes and an account in timeout is entirely how politely it asks.

So:

- **Slow on purpose.** A pause between days, configurable, defaulting to something no
  reasonable rate limiter would object to. The job is meant to run in the background for
  an hour, not to finish in five minutes.
- **Resumable, always.** Every day is written as it is fetched and the cursor is stored
  in Postgres, so an interruption -- a laptop lid, a timeout, a rate limit -- costs the
  day in flight and nothing else. Re-running skips what is already stored.
- **Newest first.** If it only ever gets through part of the history, the part it got is
  the part worth having: recent data answers more questions than 2023 does.
- **One bad day never stops the run.** A single missing endpoint is logged and left null;
  the row still lands with whatever else came back.

The Strava half is cheaper -- activities come back in one ranged call, and only the
streams cost one request each -- but the same rules apply for the same reasons.
"""

from __future__ import annotations

import argparse
import logging
import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date as date_type
from datetime import datetime, timezone
from datetime import timedelta

import httpx

from . import account, db, history
from .api import garmin_session, user_tokenstore
from .garmin_sync import GarminRateLimitError, GarminSync
from .intensity import RUNNING_SPORTS
from .strava_sync import StravaRateLimitError, StravaSync

logger = logging.getLogger(__name__)

# Seconds between two days' worth of Garmin calls. Five requests go out per day, so this
# works out well under one request per second averaged -- deliberately unhurried.
GARMIN_DAY_PAUSE_S = 1.5

# Seconds between two Strava stream fetches. Strava publishes its limits (roughly a
# hundred requests per fifteen minutes on the standard tier, though the figure has moved
# more than once) -- one every two seconds sits comfortably inside any of them.
STRAVA_STREAM_PAUSE_S = 2.0

# After a rate limit, how long to wait before trying the next day, and how many times to
# accept one before giving up on the run entirely. Backing off and continuing is right
# for a transient limit; hammering through ten of them is how a temporary throttle
# becomes a locked account.
RATE_LIMIT_BACKOFF_S = 120.0
MAX_RATE_LIMITS = 3


@dataclass
class BackfillReport:
    days_written: int = 0
    days_skipped: int = 0
    days_failed: int = 0
    activities_written: int = 0
    streams_written: int = 0
    hr_sources_written: int = 0
    stream_packed_bytes: int = 0
    stream_raw_bytes: int = 0
    stopped_early: str | None = None
    errors: list[str] = field(default_factory=list)

    def merge(self, other: "BackfillReport") -> "BackfillReport":
        self.days_written += other.days_written
        self.days_skipped += other.days_skipped
        self.days_failed += other.days_failed
        self.activities_written += other.activities_written
        self.streams_written += other.streams_written
        self.hr_sources_written += other.hr_sources_written
        self.stream_packed_bytes += other.stream_packed_bytes
        self.stream_raw_bytes += other.stream_raw_bytes
        self.stopped_early = self.stopped_early or other.stopped_early
        self.errors.extend(other.errors)
        return self


def _get(d, *keys, default=None):
    if not isinstance(d, dict):
        return default
    for key in keys:
        value = d.get(key)
        if value is not None:
            return value
    return default


def _minutes(seconds) -> int | None:
    return None if seconds is None else round(int(seconds) / 60)


def _int(value) -> int | None:
    return round(value) if isinstance(value, (int, float)) else None


def _float(value) -> float | None:
    return float(value) if isinstance(value, (int, float)) else None


# The failures that are worth a second try: the network dropped, not "this endpoint has
# nothing for that date". Over several hundred days a transient reset is a certainty, and
# treating one as no-data would leave a hole no later run would ever fill.
# `httpx.TransportError` is the Strava client's version of the same thing: it does not
# derive from OSError, so without it a reset socket on Strava was never retried.
TRANSIENT_ERRORS = (ConnectionError, TimeoutError, OSError, httpx.TransportError)
TRANSIENT_ATTEMPTS = 3
TRANSIENT_PAUSE_S = 3.0

# How many times a database write is retried, and how long it waits between attempts.
# A pooled connection that has gone stale fails once and succeeds immediately after
# (the pool replaces it), so a short ladder covers the case that actually happens.
DB_WRITE_ATTEMPTS = 3
DB_RETRY_PAUSE_S = 2.0


def _with_retry(call: Callable[[], object], what: str):
    """A network read, retried for the failures worth retrying.

    The Strava half needs this as much as the Garmin half does -- more, arguably, since
    one dropped call to `list_activities` used to take down the activities phase *and*
    the streams phase behind it, which depends on the ids it writes.
    """
    for attempt_index in range(TRANSIENT_ATTEMPTS):
        try:
            return call()
        except TRANSIENT_ERRORS:
            logger.warning(
                "%s: connessione caduta (tentativo %s/%s)", what, attempt_index + 1, TRANSIENT_ATTEMPTS
            )
            if attempt_index + 1 < TRANSIENT_ATTEMPTS:
                time.sleep(TRANSIENT_PAUSE_S)
    raise ConnectionError(f"{what}: connessione caduta {TRANSIENT_ATTEMPTS} volte")


def _write_with_retry(write: Callable[[], None]) -> bool:
    """True when the write landed. The database is as fallible as the API over a run
    this long, and one dropped connection must not cost an hour of fetching."""
    for attempt in range(DB_WRITE_ATTEMPTS):
        try:
            write()
            return True
        except Exception as exc:  # noqa: BLE001 - a transient database error is not a failed run
            if getattr(exc, "sqlstate", None) in (account.ACCOUNT_DELETED_SQLSTATE, account.ACCOUNT_DELETING_SQLSTATE):
                raise
            logger.warning("database write failed (attempt %s/%s)", attempt + 1, DB_WRITE_ATTEMPTS, exc_info=True)
            if attempt + 1 < DB_WRITE_ATTEMPTS:
                time.sleep(DB_RETRY_PAUSE_S)
    return False


# ---- one day of wellness ---------------------------------------------------------------


def fetch_day(client, day: date_type) -> dict:
    """The five per-day Garmin reads, flattened into one `wellness_day` row.

    Sequential rather than fanned out: the whole point of this job is to be gentle, and
    five concurrent requests per day multiplied across a year is exactly the shape that
    trips a rate limiter. Each call is individually wrapped -- a missing endpoint on one
    day costs that column, not the row and not the run.
    """
    day_str = day.isoformat()
    values: dict = {}

    def attempt(name: str, call: Callable[[], object]):
        """One endpoint, retried only for the failures worth retrying.

        The distinction matters more than it looks. An endpoint that has no data for a
        date -- an old watch, a feature not yet owned in 2024 -- fails the same way every
        time, and retrying it just triples the request count for a null that was always
        going to be null. A *connection reset* is the opposite: the data is there, the
        socket died, and accepting the null would punch a permanent hole in the history
        -- permanent because the day gets stored anyway and a later run skips it as
        already fetched.
        """
        for attempt_index in range(TRANSIENT_ATTEMPTS):
            try:
                return call()
            except GarminRateLimitError:
                raise
            except TRANSIENT_ERRORS:
                logger.warning(
                    "%s: connessione caduta su %s (tentativo %s/%s)",
                    day_str, name, attempt_index + 1, TRANSIENT_ATTEMPTS,
                )
                if attempt_index + 1 < TRANSIENT_ATTEMPTS:
                    time.sleep(TRANSIENT_PAUSE_S)
            except Exception:  # noqa: BLE001 - no data for this date is one null column
                logger.debug("%s unavailable for %s", name, day_str, exc_info=True)
                return None
        return None

    readiness = attempt("readiness", lambda: client.get_training_readiness(day_str))
    if isinstance(readiness, list):
        readiness = readiness[0] if readiness else None
    if isinstance(readiness, dict):
        values["readiness_score"] = _int(readiness.get("score"))
        values["readiness_level"] = readiness.get("level")

    sleep = attempt("sleep", lambda: client.get_sleep_data(day_str))
    sleep_dto = _get(sleep, "dailySleepDTO", default=sleep)
    if isinstance(sleep_dto, dict):
        values["sleep_total_min"] = _minutes(sleep_dto.get("sleepTimeSeconds"))
        values["sleep_deep_min"] = _minutes(sleep_dto.get("deepSleepSeconds"))
        values["sleep_light_min"] = _minutes(sleep_dto.get("lightSleepSeconds"))
        values["sleep_rem_min"] = _minutes(sleep_dto.get("remSleepSeconds"))
        values["sleep_awake_min"] = _minutes(sleep_dto.get("awakeSleepSeconds"))
        overall = _get(_get(sleep_dto, "sleepScores"), "overall")
        values["sleep_score"] = _int(overall.get("value")) if isinstance(overall, dict) else None

    hrv = attempt("hrv", lambda: client.get_hrv_data(day_str))
    summary = _get(hrv, "hrvSummary", default=hrv)
    values["hrv_ms"] = _int(_get(summary, "lastNightAvg", "lastNight5MinHigh"))

    stats = attempt("stats", lambda: client.get_stats(day_str))
    if isinstance(stats, dict):
        values["resting_hr"] = _int(stats.get("restingHeartRate"))
        values["body_battery"] = _int(stats.get("bodyBatteryMostRecentValue"))
        values["steps"] = _int(stats.get("totalSteps"))

    stress = attempt("stress", lambda: client.get_stress_data(day_str))
    values["stress_avg"] = _int(_get(stress, "avgStressLevel", "overallStressLevel"))

    return values


def backfill_wellness(
    user_id: str,
    *,
    days: int,
    end: date_type | None = None,
    pause_s: float = GARMIN_DAY_PAUSE_S,
    sync: GarminSync,
    on_progress: Callable[[int, int, date_type], None] | None = None,
) -> BackfillReport:
    """`days` days of wellness, newest first, skipping whatever is already stored."""
    report = BackfillReport()
    last = end or date_type.today()
    wanted = [last - timedelta(days=offset) for offset in range(days)]
    already = history.stored_days(user_id)
    todo = [day for day in wanted if day not in already]
    report.days_skipped = len(wanted) - len(todo)

    if not todo:
        history.set_progress(user_id, "wellness", done=True, note="niente da fare")
        return report

    client = sync.client
    rate_limits = 0

    for index, day in enumerate(todo, start=1):
        try:
            values = fetch_day(client, day)
        except GarminRateLimitError as error:
            rate_limits += 1
            logger.warning("rate limited on %s (%s/%s), backing off", day, rate_limits, MAX_RATE_LIMITS)
            report.errors.append(f"{day}: rate limit")
            if rate_limits >= MAX_RATE_LIMITS:
                report.stopped_early = f"rate limit di Garmin, fermato a {day}"
                history.set_progress(user_id, "wellness", cursor=day.isoformat(), note=str(error))
                break
            time.sleep(RATE_LIMIT_BACKOFF_S)
            continue
        except Exception as error:  # noqa: BLE001 - one bad day never stops the run
            logger.warning("day %s failed entirely", day, exc_info=True)
            report.days_failed += 1
            report.errors.append(f"{day}: {type(error).__name__}")
            continue

        # A day with nothing in it at all is a day the watch was in a drawer. Storing the
        # empty row is still right: it is the difference between "not fetched" and
        # "fetched, nothing there", and only the second one stops the job re-reading it.
        #
        # The write is retried because the database is as fallible as the API over a run
        # this long: a dropped Supabase connection used to take the whole job down and
        # throw away everything still in flight. A day that cannot be written after the
        # retries is simply left unstored, and the next run picks it up.
        if not _write_with_retry(lambda: history.save_wellness_day(user_id, day, values)):
            report.days_failed += 1
            report.errors.append(f"{day}: scrittura fallita")
            continue

        report.days_written += 1
        _write_with_retry(lambda: history.set_progress(user_id, "wellness", cursor=day.isoformat()))
        if on_progress:
            on_progress(index, len(todo), day)
        time.sleep(pause_s)

    if report.stopped_early is None:
        history.set_progress(user_id, "wellness", done=True, note=f"{report.days_written} giorni")
    return report


# ---- activities and their streams --------------------------------------------------------

# Seconds between two Garmin activity-detail fetches. One request each, like Strava's
# streams, and Garmin's limit is the undocumented, per-IP one this module is built around.
GARMIN_DETAIL_PAUSE_S = 2.0


def backfill_garmin_activities(
    user_id: str, *, days: int, end: date_type | None = None, sync: GarminSync, runs_only: bool = False, mark: bool = False
) -> BackfillReport:
    """Every Garmin activity in the window, as summary rows.

    The primary source: this is what the watch recorded, and it is the only source an
    account without Strava has. One ranged call (the client pages through it), and it has
    to run before the streams, which need the ids it writes.
    """
    report = BackfillReport()
    last = end or date_type.today()
    first = last - timedelta(days=days)

    for activity in sync.list_activities(first, last):
        if runs_only and activity.sport not in RUNNING_SPORTS:
            continue
        written = _write_with_retry(
            lambda: history.save_activity(
                user_id,
                "garmin",
                activity.activity_id,
                activity.date,
                {
                    "sport": activity.sport,
                    "title": activity.title,
                    "distance_km": activity.distance_km,
                    "duration_min": activity.duration_min,
                    "avg_hr": activity.avg_hr,
                    "max_hr": activity.max_hr,
                    "avg_cadence": activity.avg_cadence,
                    "avg_power": activity.avg_power,
                    "elevation_gain": activity.elevation_gain,
                    "start_time": activity.start_time,
                    "calories": activity.calories,
                    "calories_source": "garmin",
                    "summary": {"workoutId": activity.workout_id} if activity.workout_id else {},
                },
            )
        )
        if written:
            report.activities_written += 1
        else:
            report.errors.append("garmin: salvataggio attività fallito")

    if not runs_only or (mark and not report.errors):
        history.set_progress(user_id, "garmin_activities", done=True, note=f"{report.activities_written} attività")
    return report


def backfill_activities(
    user_id: str, *, days: int, end: date_type | None = None, strava: StravaSync, runs_only: bool = False,
    mark: bool = False,
) -> BackfillReport:
    """Every Strava activity in the window, as summary rows.

    One ranged call, so this is the cheap half -- and it has to run before the streams,
    which need the ids it writes.
    """
    report = BackfillReport()
    last = end or date_type.today()
    first = last - timedelta(days=days)

    activities = _with_retry(lambda: strava.list_activities(first, last), "elenco attività Strava")
    for activity in activities:
        sport = activity.get("sport_type") or activity.get("type")
        if runs_only and sport not in RUNNING_SPORTS:
            continue
        activity_id = activity.get("id")
        start = activity.get("start_date_local") or activity.get("start_date")
        if not activity_id or not start:
            continue
        try:
            day = date_type.fromisoformat(str(start)[:10])
        except ValueError:
            continue

        distance = activity.get("distance")
        moving = activity.get("moving_time")
        history.save_activity(
            user_id,
            "strava",
            int(activity_id),
            day,
            {
                "sport": sport,
                "title": activity.get("name"),
                "distance_km": round(distance / 1000, 2) if isinstance(distance, (int, float)) else None,
                "duration_min": round(moving / 60, 1) if isinstance(moving, (int, float)) else None,
                "avg_hr": _int(activity.get("average_heartrate")),
                "max_hr": _int(activity.get("max_heartrate")),
                "avg_cadence": _float(activity.get("average_cadence")),
                "avg_power": _float(activity.get("average_watts")),
                "elevation_gain": _float(activity.get("total_elevation_gain")),
                # UTC, not local: it is compared against Garmin's start to spot the same
                # workout recorded twice.
                "start_time": _utc(activity.get("start_date")),
                # Set by Strava when the activity was uploaded from elsewhere -- for a
                # Garmin upload it names the Garmin activity, the strongest duplicate signal.
                "external_id": activity.get("external_id"),
                # Strava's list has calories only for some uploads; a ride with power has
                # kilojoules of work, which at the usual ~24% efficiency equal the
                # kilocalories burned closely enough to stand in for them.
                "calories": _float(activity.get("calories")) or _float(activity.get("kilojoules")),
                "calories_source": "strava",
                "summary": {
                    "has_heartrate": activity.get("has_heartrate"),
                    "elapsed_time": activity.get("elapsed_time"),
                    "type": activity.get("type"),
                },
            },
        )
        report.activities_written += 1

    if not runs_only or (mark and not report.errors):
        history.set_progress(user_id, "activities", done=True, note=f"{report.activities_written} attività")
    return report


def _utc(raw) -> datetime | None:
    """Strava's `start_date` ("2026-09-24T17:26:47Z") as an aware datetime."""
    if not raw:
        return None
    try:
        return datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except ValueError:
        return None


def backfill_streams(
    user_id: str,
    *,
    source: str,
    activity_ids: list[int],
    fetch: Callable[[int], dict | None],
    pause_s: float,
    on_progress: Callable[[int, int, int], None] | None = None,
) -> BackfillReport:
    """One stream fetch per activity, packed on the way in, for either source.

    The packing happens here rather than at read time so the uncompressed JSON never
    touches the database at all -- which is the whole reason the history fits in
    megabytes instead of gigabytes.

    `activity_ids` is fetched in the order given, so callers pass it newest first: a run
    that gets cut short keeps the part worth having. A rate limit ends the run rather
    than being retried -- every stream so far is already written, and the next run skips
    them.
    """
    report = BackfillReport()
    already = history.stored_stream_ids(user_id, source)
    todo = [activity_id for activity_id in activity_ids if activity_id not in already]

    for index, activity_id in enumerate(todo, start=1):
        try:
            streams = _with_retry(lambda: fetch(activity_id), f"stream {source} {activity_id}")
        except (GarminRateLimitError, StravaRateLimitError) as error:
            logger.warning("rate limit reading %s stream %s; stopping this run", source, activity_id)
            report.stopped_early = str(error)
            break
        except Exception as error:  # noqa: BLE001 - one unreadable activity is not a failed run
            logger.warning("streams failed for %s %s", source, activity_id, exc_info=True)
            report.errors.append(f"{source} {activity_id}: {type(error).__name__}")
            time.sleep(pause_s)
            continue

        packed = history.pack_streams(streams) if streams else None
        if packed is not None and _write_with_retry(lambda: history.save_stream(user_id, source, activity_id, packed)):
            report.streams_written += 1
            report.stream_packed_bytes += packed.packed_bytes
            report.stream_raw_bytes += packed.raw_bytes
        if on_progress:
            on_progress(index, len(todo), activity_id)
        time.sleep(pause_s)

    history.set_progress(user_id, f"{source}_streams", done=report.stopped_early is None,
                         note=f"{report.streams_written} stream")
    return report


def backfill_hr_sources(
    user_id: str,
    *,
    activity_ids: list[int],
    fetch: Callable[[int], str | None],
    pause_s: float,
) -> BackfillReport:
    """Which sensor recorded each Garmin activity's heart rate, chest strap or wrist.

    What lets a heart-rate anomaly be blamed on the optical sensor, or not: the same
    pattern on strap-recorded runs means it is not the watch. An answer the summary does
    not give is stored as `unknown`, so it is not asked for again on every sync.
    """
    report = BackfillReport()
    for activity_id in activity_ids:
        try:
            source = _with_retry(lambda: fetch(activity_id), f"hr source {activity_id}")
        except GarminRateLimitError as error:
            logger.warning("rate limit reading hr source %s; stopping this run", activity_id)
            report.stopped_early = str(error)
            break
        except Exception as error:  # noqa: BLE001 - one unreadable activity is not a failed run
            logger.warning("hr source failed for %s", activity_id, exc_info=True)
            report.errors.append(f"hr_source {activity_id}: {type(error).__name__}")
            time.sleep(pause_s)
            continue
        if _write_with_retry(lambda: history.save_hr_source(user_id, activity_id, source or "unknown")):
            report.hr_sources_written += 1
        time.sleep(pause_s)
    return report


# ---- the whole thing ----------------------------------------------------------------------


def run(
    user_id: str,
    *,
    days: int = 730,
    end: date_type | None = None,
    wellness: bool = True,
    activities: bool = True,
    streams: bool = True,
    pause_s: float = GARMIN_DAY_PAUSE_S,
    on_progress: Callable[[str, int, int, object], None] | None = None,
) -> BackfillReport:
    """Everything, for one user: Garmin first, then Strava if it is connected.

    Garmin first because it is the source every user has. Strava fills in what the watch
    did not record, and is skipped without complaint when it is not connected -- a
    Garmin-only account is the normal case, not an error.

    Opens each provider's tokenstore once for the life of the run rather than per call:
    materializing an encrypted tokenstore out of Postgres is a round trip and a temp
    directory, and doing that seven hundred times would cost more than the fetching.
    """
    history.ensure_schema()
    report = BackfillReport()
    last = end or date_type.today()

    def progress(phase: str):
        return (lambda i, n, item: on_progress(phase, i, n, item)) if on_progress else None

    def garmin_half(sync):
        if wellness:
            report.merge(
                backfill_wellness(user_id, days=days, pause_s=pause_s, sync=sync, on_progress=progress("wellness"))
            )
        if activities:
            report.merge(backfill_garmin_activities(user_id, days=days, end=last, sync=sync))
        if streams and not report.stopped_early:
            report.merge(
                backfill_streams(
                    user_id,
                    source="garmin",
                    activity_ids=history.activities_needing_stream(
                        user_id, "garmin", last - timedelta(days=days), last
                    ),
                    fetch=sync.get_activity_streams,
                    pause_s=GARMIN_DETAIL_PAUSE_S,
                    on_progress=progress("garmin_streams"),
                )
            )
        if streams and not report.stopped_early:
            report.merge(
                backfill_hr_sources(
                    user_id,
                    activity_ids=history.activities_needing_hr_source(
                        user_id, last - timedelta(days=days), last
                    ),
                    fetch=sync.get_activity_hr_source,
                    pause_s=GARMIN_DETAIL_PAUSE_S,
                )
            )

    garmin_session.run(user_id, garmin_half)

    if (activities or streams) and not report.stopped_early:
        try:
            report.merge(_strava_half(user_id, days=days, end=last, activities=activities, streams=streams,
                                      on_progress=progress("strava_streams")))
        except StravaRateLimitError:
            report.stopped_early = "Strava rate limit"
        except Exception as error:  # noqa: BLE001 - Strava is optional; the Garmin half stands
            # A Strava failure used to end the whole run after the Garmin half had already
            # done the expensive part -- and skip the duplicate pass below, leaving every
            # workout on both sources counted twice until the next successful sync.
            logger.warning("Strava half of the history sync failed", exc_info=True)
            report.errors.append(f"strava: {type(error).__name__}")

    history.resolve_duplicates(user_id, last - timedelta(days=days), last)
    return report


def _strava_half(
    user_id: str,
    *,
    days: int,
    end: date_type,
    activities: bool,
    streams: bool,
    on_progress: Callable[[int, int, int], None] | None,
    runs_only: bool = False,
    mark: bool = False,
) -> BackfillReport:
    """Strava's activities and streams, when Strava is connected; nothing when it is not."""
    report = BackfillReport()
    with user_tokenstore.materialized_strava_paths(user_id) as (tokenstore, shoestore):
        strava = StravaSync(tokenstore=str(tokenstore), shoestore=str(shoestore))
        if not strava.connection_status()["connected"]:
            return report
        if activities:
            report.merge(backfill_activities(user_id, days=days, end=end, strava=strava, runs_only=runs_only,
                                             mark=mark))
        if streams:
            # Before the streams, so the candidates below already know which Strava rows
            # are workouts the watch has covered.
            if activities:
                history.resolve_duplicates(user_id, end - timedelta(days=days), end)
            report.merge(
                backfill_streams(
                    user_id,
                    source="strava",
                    activity_ids=history.activities_needing_stream(
                        user_id, "strava", end - timedelta(days=days), end
                    ),
                    fetch=strava.get_activity_streams,
                    pause_s=STRAVA_STREAM_PAUSE_S,
                    on_progress=on_progress,
                )
            )
    return report


# ---- keeping it current ------------------------------------------------------------------

# How recent an incremental sync reaches. A week covers someone who opens the app once a
# week, and it is only one ranged list call per source plus a detail per new activity.
INCREMENTAL_DAYS = 7

# The shortest gap between two syncs for one user. Opening the app five times in an hour
# should cost Garmin one sync, not five.
SYNC_THROTTLE_S = 30 * 60

# A sync still marked running after this long belongs to a process that died. The full
# first backfill -- two years of wellness at five calls a day -- is the long case, at
# roughly an hour.
SYNC_STALE_S = 3 * 60 * 60

FULL_DAYS = 730


# The progress row that records a full pass finishing cleanly.
FULL_SYNC_TASK = "full_sync"


def sync_mode(user_id: str) -> str:
    """"full" until one full pass has finished cleanly, "incremental" after.

    Not "until there are Garmin activities": a full pass that stored the Garmin half and
    then failed on Strava would otherwise never be repeated, and the Strava rows it did
    not re-list would stay without the start times duplicate matching needs. Repeating a
    full pass is cheap once most of it is stored -- every stream already there is skipped.
    """
    progress = history.get_progress(user_id, FULL_SYNC_TASK)
    return "incremental" if progress and progress.get("done") else "full"


def sync_user(user_id: str, mode: str) -> BackfillReport:
    """One sync, already claimed through `history.claim_sync`; always released."""
    note = f"{mode}: failed"
    try:
        if mode == "full":
            report = run(user_id, days=FULL_DAYS)
        else:
            # After a stop, reach back to the last successful read: a hole left in the
            # history would be read as training skipped.
            gap = history.days_since_sync(user_id, date_type.today()) or 0
            report = run(user_id, days=min(max(INCREMENTAL_DAYS, gap), FULL_DAYS), wellness=False)
        # A single unreadable activity can be skipped. A failed provider phase or a
        # rate limit needs another full pass.
        whole_phase_failed = any(error.startswith(("strava:", "garmin:")) for error in report.errors)
        if mode == "full" and not report.stopped_early and not whole_phase_failed:
            history.set_progress(user_id, FULL_SYNC_TASK, done=True, note="completo")
        note = f"{mode}: {report.activities_written} attività, {report.streams_written} stream"
        if report.stopped_early:
            note += " (interrotto: rate limit)"
        return report
    except Exception:
        logger.warning("history sync (%s) failed", mode, exc_info=True)
        raise
    finally:
        history.release_sync(user_id, note=note)


# The cron reads a two-day window of summaries and spaces out account reads. Both
# providers can throttle by IP or application, so a 429 stops the entire cron pass.
POLL_DAYS = 1
POLL_USER_PAUSE_S = 15
POLL_MAX_USERS = 24
POLL_BACKOFF_S = 15 * 60
# Allow a rerun after the service's 15-minute timeout without blocking check-ins
# for the full import's three-hour lease.
POLL_STALE_S = 20 * 60
POLL_BACKOFF_TASK = "checkin_sync_backoff"


def _poll_user(user_id: str, use_garmin: bool, use_strava: bool, *, end: date_type) -> BackfillReport:
    report = BackfillReport()
    # The pass extends what an earlier sync covered; on its own it proves nothing about
    # the weeks before.
    gap = history.days_since_sync(user_id, end)
    days, mark = min(max(POLL_DAYS, gap or 0), FULL_DAYS), gap is not None
    try:
        if use_garmin:
            try:
                report.merge(garmin_session.run(user_id, lambda sync: backfill_garmin_activities(
                    user_id, days=days, end=end, sync=sync, runs_only=True, mark=mark
                )))
            except user_tokenstore.GarminReconnectRequired:
                pass
            except GarminRateLimitError:
                raise
            except Exception:
                logger.warning("Importazione periodica Garmin non riuscita", exc_info=True)
                report.errors.append("garmin: importazione non riuscita")

        if use_strava:
            try:
                report.merge(_strava_half(user_id, days=days, end=end, activities=True, streams=False,
                                          on_progress=None, runs_only=True, mark=mark))
            except StravaRateLimitError:
                raise
            except Exception:
                logger.warning("Importazione periodica Strava non riuscita", exc_info=True)
                report.errors.append("strava: importazione non riuscita")
    finally:
        # A provider may rate-limit after the other has already written summaries.
        try:
            history.resolve_duplicates(user_id, end - timedelta(days=days), end)
        except Exception:
            logger.warning("Riconciliazione delle attività importate non riuscita", exc_info=True)
            report.errors.append("Riconciliazione attività non riuscita")
    return report


def poll_recent_runs(*, now: datetime | None = None) -> dict[str, int]:
    from .notifications import timezone_rome

    summary = {"users": 0, "activities_written": 0, "errors": 0, "rate_limited": 0}
    fixed_now = now
    now = now or datetime.now(timezone.utc)
    end = now.astimezone(timezone_rome()).date()
    task = history.PERIODIC_SYNC_TASK
    lock_url = os.getenv("PASSO_HISTORY_LOCK_DATABASE_URL") or os.getenv("PASSO_GARMIN_LOCK_DATABASE_URL")
    with db.advisory_session_lock("passo-checkin-sync", url=lock_url) as acquired:
        if not acquired:
            return summary
        backoff = history.get_progress("", POLL_BACKOFF_TASK)
        until = _utc(backoff.get("cursor")) if backoff else None
        if until and now < until:
            summary["rate_limited"] = 1
            return summary

        for user_id, use_garmin, use_strava in history.periodic_candidates():
            try:
                claimed = history.claim_sync(user_id, throttle_s=SYNC_THROTTLE_S, stale_s=POLL_STALE_S,
                                             task=task, other_stale_s=SYNC_STALE_S)
            except Exception:
                logger.warning("Blocco importazione periodica non disponibile", exc_info=True)
                summary["errors"] += 1
                continue
            if not claimed:
                continue
            try:
                if summary["users"]:
                    time.sleep(POLL_USER_PAUSE_S)
                summary["users"] += 1
                report = _poll_user(user_id, use_garmin, use_strava, end=end)
                summary["activities_written"] += report.activities_written
                summary["errors"] += bool(report.errors)
            except (GarminRateLimitError, StravaRateLimitError) as exc:
                delay = max(POLL_BACKOFF_S, getattr(exc, "retry_after_seconds", None) or 0)
                until = (fixed_now or datetime.now(timezone.utc)) + timedelta(seconds=delay)
                history.set_progress("", POLL_BACKOFF_TASK, cursor=until.isoformat())
                summary["rate_limited"] = 1
                break
            except Exception:
                logger.warning("Importazione periodica non riuscita per un utente", exc_info=True)
                summary["errors"] += 1
            finally:
                try:
                    history.release_sync(user_id, task=task)
                except Exception:
                    logger.warning("Rilascio dell'importazione periodica non riuscito", exc_info=True)
                    summary["errors"] += 1
            if summary["users"] >= POLL_MAX_USERS:
                break
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Importa le corse recenti per il check-in.")
    parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    try:
        summary = poll_recent_runs()
    finally:
        db.close_pool()
    print(" ".join(f"{key}={value}" for key, value in summary.items()))
    return 1 if summary["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
