"""What a plan starts from, read in one place.

The path preview, the AI draft (model or rules), the review of a draft and the renewal all
start from here, so the same data give the same phases, volumes, days and paces.

- **Recorded training wins** when it is enough (running in two of the last four weeks);
  otherwise what the athlete declared (profile and availability) stands in for it.
- **No data is not skipped training.** When a connected watch or app has stopped sending
  activities, the figures are read up to the last day known, and the app says so.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass, replace
from datetime import date, timedelta

from . import athlete, history, intensity, levels, plan_generator, plan_rules, plan_skeleton, prescription

logger = logging.getLogger(__name__)

# A connected source is stale when the last day fully known is older than this.
FRESH_DAYS = 3
# Recorded training older than this no longer says what the athlete does now.
OLD_HISTORY_DAYS = 56
# A declared time older than this gives no paces.
RECENT_TIME_DAYS = 365
# Weeks at the start of a path with no quality for someone who declared an injury.
INJURY_EASY_WEEKS = 4

SOURCE_RECORDED = "storico"
SOURCE_DECLARED = "dichiarato"
PACES_FROM_TIME = "tempo_recente"


# ---- how far the history is known ---------------------------------------------------------


@dataclass(frozen=True)
class History:
    # A watch or app is, or was, sending activities.
    connected: bool
    # The last day whose training is certainly in the database.
    known_until: date | None
    today: date
    # The activity list was read successfully at least once.
    synced_before: bool = False

    @property
    def stale(self) -> bool:
        return self.connected and (self.known_until is None or self.known_until < self.today - timedelta(FRESH_DAYS))

    @property
    def missing(self) -> str | None:
        """What the app has not received, in the user's words; None when up to date."""
        if not self.stale:
            return None
        if self.known_until is None:
            return "Non ho ancora ricevuto le tue corse"
        since = self.known_until + timedelta(days=1)
        return f"Non ricevo le tue corse dal {since.day}/{since.month}"


def history_state(user_id: str, today: date) -> History:
    connected, synced, last_activity = history.sync_evidence(user_id, today)
    # A sync covers the days before it; the day it ran on may still be trained.
    known = [day for day in (synced - timedelta(days=1) if synced else None, last_activity) if day]
    return History(connected, max(known, default=None), today, synced is not None)


# ---- the basis ------------------------------------------------------------------------------


@dataclass
class Basis:
    today: date
    # What the path and the rules start from: recorded, or declared when that is thin.
    context: plan_rules.RuleContext
    # The same, from recorded training only (a renewal counts the written weeks instead
    # of the declaration).
    recorded: plan_rules.RuleContext
    days: list
    running_days: int | None
    source: str
    bands: plan_generator.PaceBands | None
    bands_source: str | None
    # Availability as the generator reads it, with `day_minutes` and `injured`.
    constraints: dict
    history: History

    @property
    def level(self) -> int:
        return self.context.effective_level


def _coach_inputs(user_id: str, paces: bool) -> tuple[bool, object]:
    """(a threshold is known, the pace profile)."""
    from .api.routes_coach import _zones, coach_state

    try:
        threshold = _zones(user_id) is not None
        state = coach_state(user_id) if paces else None
    except Exception:  # no paces is a plan by time, not a failed plan
        logger.warning("Ritmi e soglia non leggibili", exc_info=True)
        return False, None
    return threshold, state[1].profile if state and state[1] else None


def load(user_id: str, today: date, *, asked: dict | None = None, write: bool = False,
         paces: bool = True) -> Basis:
    """`asked` overrides what is saved (the path preview); `write` stores a level the
    history has newly reached; `paces=False` skips reading the pace profile."""
    from .programs import get_constraints

    threshold_available, profile = _coach_inputs(user_id, paces)

    asked = {key: value for key, value in (asked or {}).items() if value is not None}
    try:
        saved = athlete.get_data(user_id) or {}
    except Exception:  # a missing profile never stops a plan
        logger.warning("Dati dichiarati non leggibili", exc_info=True)
        saved = {}
    declared = {**{k: v for k, v in saved.items() if v is not None}, **asked}

    days = [levels.DayTraining(**row) for row in history.daily_training(
        user_id, today - timedelta(days=levels.LOOKBACK_DAYS), today,
        running_sports=intensity.RUNNING_SPORTS, min_minutes=levels.MIN_SESSION_MINUTES)]
    known = history_state(user_id, today)
    # Stale: the weeks are counted back from the last day known, not from today.
    anchor = known.known_until + timedelta(days=1) if known.stale and known.known_until else today
    usable = days
    if known.stale and (known.known_until is None or (today - known.known_until).days > OLD_HISTORY_DAYS):
        usable = []

    stored = history.load_profile(user_id)
    assessment = levels.assess(days, today=anchor, threshold_available=threshold_available,
                               reached_level=stored["reached_level"], adaptation_mode=stored["adaptation_mode"])
    if write and assessment.computed_level > stored["reached_level"]:
        history.raise_reached_level(user_id, assessment.computed_level)
    monday = anchor - timedelta(days=anchor.weekday())
    longest = history.longest_run(
        user_id, monday - timedelta(weeks=plan_rules.LONGEST_RUN_WEEKS), monday - timedelta(days=1),
        running_sports=intensity.RUNNING_SPORTS) if usable else None
    recorded = replace(plan_rules.context_from_days(
        usable, today=anchor, effective_level=assessment.effective_level, longest=longest),
        today=today, race_days=history.race_days(user_id))
    context, source = recorded, SOURCE_RECORDED
    running_days = plan_generator.recent_running_days(usable, anchor)

    if recorded.recent_weekly_minutes is None:
        source = SOURCE_DECLARED
        weekly = declared.get("weekly_minutes") or None
        running_days = declared.get("runs_per_week") or running_days
        level = assessment.effective_level
        if stored["reached_level"] <= 1 and declared.get("experience") in ("1_3_anni", "3_piu") and (weekly or 0) >= 90:
            level = max(level, 2)
        recorded = replace(recorded, effective_level=level)
        share = plan_skeleton.LONG_RUN_SHARE.get(running_days or 3, plan_skeleton.LONG_RUN_SHARE_MANY_DAYS)
        context = replace(recorded, recent_weekly_minutes=weekly,
                          recent_longest_run=round(weekly * share) if weekly else recorded.recent_longest_run)

    bands, bands_source = plan_generator.pace_bands(profile), SOURCE_RECORDED
    if bands is None:
        time = _recent_time(declared, today)
        bands, bands_source = (bands_from_time(*time), PACES_FROM_TIME) if time else (None, None)

    constraints = {k: v for k, v in get_constraints(user_id).items() if k != "revision" and v is not None}
    constraints.update({k: asked[k] for k in ("available_days", "weekday_minutes", "weekend_minutes", "long_run_day")
                        if k in asked})
    caps = {day: constraints.get("weekend_minutes" if day >= 5 else "weekday_minutes") for day in range(7)}
    if any(value is not None for value in caps.values()):
        constraints["day_minutes"] = {day: value for day, value in caps.items() if value is not None}
    if declared.get("injuries"):
        constraints["injured"] = True
    return Basis(today, context, recorded, days, running_days, source, bands, bands_source, constraints, known)


def _recent_time(declared: dict, today: date) -> tuple[float, int] | None:
    """(km, seconds) of the declared time, when recent enough."""
    given = declared.get("recent_time") or {
        "distance_km": declared.get("recent_distance_km"), "seconds": declared.get("recent_seconds"),
        "date": declared.get("recent_date")}
    if not (given.get("distance_km") and given.get("seconds") and given.get("date")):
        return None
    when = given["date"] if isinstance(given["date"], date) else date.fromisoformat(given["date"])
    if not today - timedelta(days=RECENT_TIME_DAYS) <= when <= today:
        return None
    return float(given["distance_km"]), int(given["seconds"])


def bands_from_time(distance_km: float, seconds: int) -> plan_generator.PaceBands:
    """Paces from one recent time: the threshold is the pace one could hold for an hour
    (Riegel, exponent 1.06), the others follow as for a history-based profile."""
    distance = distance_km * (3600 / seconds) ** (1 / 1.06)
    threshold = round(3600 / distance)
    easy = round(threshold * 1.25)
    fast = round(threshold * prescription.VO2_PACE_FACTOR)
    band = prescription.PACE_BAND_SEC
    return plan_generator.PaceBands(
        easy=plan_generator.PaceBand(easy - plan_generator.EASY_BAND_SEC, easy + plan_generator.EASY_BAND_SEC),
        threshold=plan_generator.PaceBand(threshold - band, threshold + band),
        fast=plan_generator.PaceBand(fast - band, fast + band))


# ---- the path fitted to the athlete ---------------------------------------------------------


def day_caps(constraints: dict) -> dict[int, float]:
    """The weekdays a run can go on, with the minutes each may hold."""
    available = constraints.get("available_days")
    daily = constraints.get("max_daily_minutes")
    by_day = constraints.get("day_minutes") or {}
    caps = {}
    for day in range(7):
        cap = min(math.inf if daily is None else daily, by_day.get(day, math.inf))
        if (available is None or day in available) and cap >= plan_generator.MIN_EASY_MINUTES:
            caps[day] = cap
    return caps


def signature(constraints: dict) -> dict:
    """What a saved path depends on besides goal and level: it is redrawn when this changes."""
    return {"days": {str(day): None if cap == math.inf else cap for day, cap in day_caps(constraints).items()},
            "injured": bool(constraints.get("injured"))}


def fit(weeks: list, constraints: dict, origin: date) -> tuple[list, bool]:
    """The path's weeks inside the days and time available, and careful after an injury.
    `origin` is the path's first Monday. The flag says volume was lost to availability."""
    caps = day_caps(constraints)
    if not caps:
        return weeks, False
    injured = bool(constraints.get("injured"))
    out, clipped = [], False
    for week in weeks:
        count = min(week.running_days, len(caps))
        room = sum(sorted(caps.values(), reverse=True)[:count])
        target = week.target_minutes if room >= week.target_minutes else int(room // 5 * 5)
        long_run = int(min(week.long_run_minutes, max(caps.values())))
        quality = min(week.quality_sessions, max(0, count - plan_skeleton.EASY_DAYS_BEYOND_QUALITY))
        if injured:
            quality = 0 if (week.monday - origin).days // 7 < INJURY_EASY_WEEKS else min(1, quality)
        clipped = clipped or target < week.target_minutes
        reason = week.reason
        if (target, long_run, count) != (week.target_minutes, week.long_run_minutes, week.running_days) \
                or quality != week.quality_sessions:
            label = plan_skeleton.PHASE_LABELS.get(week.phase, week.phase.capitalize())
            reason = (f"{label}. {target} minuti, lungo fino a {long_run}, {count} giorni di corsa: "
                      "adattata ai tuoi giorni.")
        out.append(replace(week, target_minutes=target, long_run_minutes=long_run, running_days=count,
                           quality_sessions=quality, reason=reason))
    return out, clipped


def path(basis: Basis, goal, start: date, *, horizon_weeks: int, fitted: bool = True) -> tuple[list, bool]:
    """The whole path of a new program, week by week."""
    monday = start - timedelta(days=start.weekday())
    weeks = plan_skeleton.build_skeleton(plan_skeleton.SkeletonInputs(
        start=monday, effective_level=basis.level, recent_weekly_minutes=basis.context.recent_weekly_minutes,
        recent_running_days=basis.running_days, goal=goal, horizon_weeks=horizon_weeks))
    return fit(weeks, basis.constraints, monday) if fitted else (weeks, False)
