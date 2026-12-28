"""Technique endpoints: what a finished activity says about how it was done.

Thin adapters over `technique.py`, same as every other route module here -- the bands
and the verdicts live there, the Garmin calls live in `garmin_session`, and the sentence
a coach would say over the top lives in `llm.py`.

Both answers are cached: an activity that has already happened cannot change, so the
only thing a second request buys is a second pair of Garmin calls. The narrative is
cached harder still, because it is the one that costs money.
"""

from __future__ import annotations

import logging
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from fastapi.concurrency import run_in_threadpool

from .. import athlete, history, intensity, run_laps, llm, nutrition, paces, prescription, technique, workout_analysis, zone_recalibration
from . import garmin_session, routes_strava, schemas
from .auth import current_user_id
from .cache import (
    TTL_COACH_EXECUTION,
    TTL_COACH_NARRATIVE,
    TTL_COACH_PLAN,
    TTL_COACH_TECHNIQUE,
    TTL_COACH_TREND,
    TTL_COACH_WORKOUT_ANALYSIS,
    TTL_COACH_ZONES,
    cache,
)

logger = logging.getLogger(__name__)

router = APIRouter()


def _form(user_id: str, activity_id: int, refresh: bool = False) -> technique.ActivityForm:
    return cache.get_or_call(
        "coach:technique",
        user_id,
        activity_id,
        TTL_COACH_TECHNIQUE,
        lambda: garmin_session.run(user_id, lambda sync: technique.fetch_activity_form(activity_id, sync)),
        refresh=refresh,
    )


@router.get("/coach/technique/{activity_id}", response_model=schemas.ActivityFormResponse)
async def coach_technique(
    activity_id: int, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.ActivityFormResponse:
    form = await run_in_threadpool(_form, user_id, activity_id, refresh)
    return schemas.ActivityFormResponse.from_model(form)


@router.get("/coach/technique/{activity_id}/narrative", response_model=schemas.NarrativeResponse)
async def coach_technique_narrative(
    activity_id: int, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.NarrativeResponse:
    """The same read, phrased -- falling back to its deterministic headline.

    The verdicts are decided before the model is asked (see `technique.coach_facts`): it
    phrases a conclusion, it does not reach one.
    """
    form = await run_in_threadpool(_form, user_id, activity_id)

    def compute() -> schemas.NarrativeResponse:
        text = llm.write_coach_narrative(technique.coach_facts(form))
        if text:
            return schemas.NarrativeResponse(text=text, source="model")
        fallback = f"{form.headline}. {form.focus}" if form.focus else form.headline
        return schemas.NarrativeResponse(text=fallback, source="template")

    return await run_in_threadpool(
        lambda: cache.get_or_call("coach:narrative", user_id, activity_id, TTL_COACH_NARRATIVE, compute, refresh=refresh)
    )


def _with_laps(user_id: str, res: workout_analysis.WorkoutAnalysisResult) -> workout_analysis.WorkoutAnalysisResult:
    """Attach Garmin laps / repeats / HR-zone seconds; a failure leaves them None."""
    try:
        extra = garmin_session.run(user_id, lambda sync: run_laps.fetch(sync, res.activity_id, res.title))
        res.laps, res.repeats, res.hr_time_in_zones = extra["laps"], extra["repeats"], extra["hr_time_in_zones"]
    except Exception:  # noqa: BLE001 - Garmin not linked/unreachable: the km-split screen still works
        logger.info("laps enrichment skipped for %s", res.activity_id, exc_info=True)
    return res


def _workout_analysis(
    user_id: str, activity_id: int, refresh: bool = False
) -> workout_analysis.WorkoutAnalysisResult | None:
    def compute() -> workout_analysis.WorkoutAnalysisResult | None:
        zones = _zones(user_id)
        res = workout_analysis.compute_workout_analysis(user_id, activity_id, zones=zones)
        if res is not None:
            _with_laps(user_id, res)
            if zones and zones.manual_bounds is not None:
                activity = history.get_activity(user_id, activity_id) or {}
                streams = history.load_workout_streams(user_id, activity.get("source", "garmin"), activity_id)
                res.hr_time_in_zones = intensity.manual_zone_times(streams or {}, zones.manual_bounds)
            return res
        # If not found in stored history, attempt live Strava streams
        try:
            streams = routes_strava._run(user_id, lambda sync: sync.get_activity_streams(activity_id))
            if streams and streams.get("time"):
                fallback_act = {
                    "source": "strava",
                    "activity_id": activity_id,
                    "day": date.today(),
                    "sport": "running",
                    "title": "Corsa",
                }
                result = workout_analysis.compute_workout_analysis(
                    user_id, activity_id, zones=zones, fallback_streams=streams, fallback_activity=fallback_act
                )
                if result and zones and zones.manual_bounds is not None:
                    result.hr_time_in_zones = intensity.manual_zone_times(streams, zones.manual_bounds)
                return result
        except Exception:
            pass
        return None

    return cache.get_or_call(
        "coach:workout_analysis",
        user_id,
        activity_id,
        TTL_COACH_WORKOUT_ANALYSIS,
        compute,
        refresh=refresh,
    )


@router.get("/coach/workout-analysis/{activity_id}", response_model=schemas.WorkoutAnalysisResponse | None)
async def coach_workout_analysis(
    activity_id: int, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.WorkoutAnalysisResponse | None:
    """Multi-signal root-cause analysis for a completed workout."""
    result = await run_in_threadpool(_workout_analysis, user_id, activity_id, refresh)
    if result is None:
        return None
    return schemas.WorkoutAnalysisResponse.from_model(result)


@router.get("/coach/workout-analysis/{activity_id}/narrative", response_model=schemas.NarrativeResponse)
async def coach_workout_analysis_narrative(
    activity_id: int, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.NarrativeResponse:
    """The root-cause analysis phrased by a coach, falling back to deterministic facts."""
    result = await run_in_threadpool(_workout_analysis, user_id, activity_id)
    if result is None:
        return schemas.NarrativeResponse(text="Nessun dato di stream disponibile per questa seduta.", source="template")

    def compute() -> schemas.NarrativeResponse:
        facts = {
            "titolo": result.title,
            "distanza_km": result.distance_km,
            "passo_medio": result.avg_pace_formatted,
            "battiti_medi": result.avg_hr,
            "anomalie": [
                {"tipo": b.kind, "minuto": int(round(b.time_sec / 60.0)), "dettaglio": b.detail}
                for b in result.breakpoints
            ],
            "conclusioni": [
                {"titolo": f.title, "cosa": f.what_happened, "perche": f.why_it_happened, "azione": f.how_to_improve}
                for f in result.findings
            ],
            "affidabilita_battito": result.hr_reliability,
            "analisi_gara": (
                {
                    "livello_atleta": result.race_analysis["level"],
                    "punti_chiave": result.race_analysis["insights"],
                    "meta": result.race_analysis["halves"],
                    "calo_finale": result.race_analysis["fade"],
                    "tenuta_aerobica": result.race_analysis["decoupling"],
                }
                if result.race_analysis
                else None
            ),
        }
        text = llm.write_workout_diagnosis(facts)
        if text:
            return schemas.NarrativeResponse(text=text, source="model")
        fallback = result.headline
        if result.findings:
            fallback += f". {result.findings[0].why_it_happened}"
        return schemas.NarrativeResponse(text=fallback, source="template")

    return await run_in_threadpool(
        lambda: cache.get_or_call(
            "coach:workout_narrative", user_id, activity_id, TTL_COACH_NARRATIVE, compute, refresh=refresh
        )
    )


@router.post("/coach/trend", response_model=schemas.CoachTrendResponse)
async def coach_trend(
    payload: schemas.CoachTrendRequest, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.CoachTrendResponse:
    """The same metrics, followed across recent sessions of one sport.

    Reads several activities behind one request, so it is the expensive endpoint here --
    but every activity it touches lands in the same per-activity cache
    `/coach/technique/{id}` fills, so opening a single session afterwards is free, and
    so is coming back to this one.
    """

    def compute() -> schemas.CoachTrendResponse:
        forms = garmin_session.run(user_id, lambda sync: technique.fetch_trend(payload.activity_ids, sync))
        # Seed the per-activity cache with what this already paid for. Without it the
        # claim above is false: tapping a session right after viewing the trend would
        # re-read the very activity that was just fetched.
        for form in forms:
            cache.put("coach:technique", user_id, form.activity_id, TTL_COACH_TECHNIQUE, form)
        return schemas.CoachTrendResponse(
            sessions_read=len(forms),
            trends=[schemas.MetricTrendOut.from_model(t) for t in technique.build_trends(forms)],
        )

    key = tuple(payload.activity_ids[: technique.MAX_TREND_ACTIVITIES])
    return await run_in_threadpool(
        lambda: cache.get_or_call("coach:trend", user_id, key, TTL_COACH_TREND, compute, refresh=refresh)
    )


# ---- planned against executed ----------------------------------------------------------


def _zones(user_id: str) -> intensity.Zones | None:
    bounds = athlete.get_settings(user_id)["zone_overrides"]["hr_upper_bpm"]
    return intensity.Zones.from_manual(bounds) if bounds is not None else _automatic_zones(user_id)


def _estimated_zones(user_id: str) -> zone_recalibration.ZoneRecalibrationResult:
    return cache.get_or_call(
        "coach:zone_estimate", user_id, history.streams_version(user_id), TTL_COACH_ZONES,
        lambda: zone_recalibration.recalibrate_zones(user_id=user_id),
    )


def _automatic_zones(user_id: str) -> intensity.Zones | None:
    """The athlete's own zone boundaries, or nothing.

    Nothing is a supported answer and the screen says so: zones guessed from an age
    formula would carry an error wider than the bands they define, so this module would
    rather show no analysis than a confident wrong one.
    """


    def read() -> intensity.Zones:
        threshold = garmin_session.run(user_id, lambda sync: sync.lactate_threshold())
        heart_rate = threshold.get("threshold_hr")
        if not heart_rate:
            raise _NoZones
        return intensity.Zones.from_threshold(heart_rate, source="garmin")

    # Cached when there is an answer only: `lactate_threshold` degrades a timeout to "no
    # estimate", and caching that would hide real zones for the whole TTL. Cached at all
    # because the level (and so every limit and move warning) reads it, and a drag and
    # drop is no reason for a Garmin round-trip.
    try:
        return cache.get_or_call("coach:zones", user_id, "threshold", TTL_COACH_ZONES, read)
    except _NoZones:
        pass
    except Exception:  # noqa: BLE001 - Garmin unreachable: the estimate below still answers
        logger.info("Garmin threshold unavailable", exc_info=True)

    # No threshold on the Garmin account: the one estimated from the athlete's own hard
    # runs (zone_recalibration, sensor-locked runs excluded), marked as an estimate. Before
    # this, "Come ti alleni" proposed a threshold while "Come ti alleni davvero" said there
    # were no zones -- two screens contradicting each other about the same athlete.
    def estimate() -> intensity.Zones:
        result = _estimated_zones(user_id)
        if not result.estimated_lthr:
            raise _NoZones
        return intensity.Zones.from_threshold(result.estimated_lthr, source="stimato")

    try:
        return cache.get_or_call("coach:zones", user_id, "estimate", TTL_COACH_ZONES, estimate)
    except _NoZones:
        return None


@router.get("/coach/zones/recalibrate", response_model=schemas.ZoneRecalibrationResponse)
async def coach_zones_recalibrate(
    lookback_days: int = 70,
    user_id: str = Depends(current_user_id),
) -> schemas.ZoneRecalibrationResponse:
    """Analyze running stream history to estimate actual LTHR and Threshold Pace,
    proposing updated 5 zones and highlighting performance improvements."""
    def compute() -> schemas.ZoneRecalibrationResponse:
        overrides = athlete.get_settings(user_id)["zone_overrides"]
        hr_bounds = overrides["hr_upper_bpm"]
        pace_bounds = overrides["pace_upper_sec_per_km"]
        current = intensity.Zones.from_manual(hr_bounds) if hr_bounds is not None else _automatic_zones(user_id)
        pace_baseline = round((pace_bounds[2] + pace_bounds[3] + 1) / 2) if pace_bounds is not None else None
        result = zone_recalibration.recalibrate_zones(
            user_id=user_id,
            current_zones=current,
            lookback_days=lookback_days,
            current_threshold_pace_sec=pace_baseline,
        )
        zone_recalibration.apply_zone_settings(
            result, hr_bounds=hr_bounds, pace_bounds=pace_bounds,
            automatic_lthr=current.threshold_hr if current and hr_bounds is None else None,
        )
        return schemas.ZoneRecalibrationResponse.from_model(result)

    return await run_in_threadpool(compute)



@router.post("/coach/execution", response_model=schemas.ExecutionBlockResponse)
async def coach_execution(
    payload: schemas.ExecutionRequest, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.ExecutionBlockResponse:
    """What the plan asked for, against what the streams say happened.

    The one screen in this app that can catch a mistake the athlete is certain they are
    not making -- easy days run too hard -- because it is the only one that reads the
    session second by second instead of through an average.

    The plan travels in the request, as it does for `/nutrition/targets` and
    `/body/readiness`: it lives on the device and the server holds no copy.
    """

    def compute() -> schemas.ExecutionBlockResponse:
        zones = _zones(user_id)
        if zones is None:
            return schemas.ExecutionBlockResponse(zones=None, block=None, sessions=[])

        sessions = [s.to_model() for s in payload.sessions]
        if not sessions:
            return schemas.ExecutionBlockResponse(zones=None, block=None, sessions=[])

        # The stored history first. Before it existed this endpoint matched against
        # Strava live and fetched a stream per session on every single view -- dozens of
        # third-party calls to redraw a screen about sessions that finished weeks ago.
        # Now the backfill has already paid for all of it, and a miss falls back to the
        # network only for the sessions the job has not reached yet.
        stored = {
            row["day"]: row
            for row in history.activities_between(
                user_id, min(s.date for s in sessions), max(s.date for s in sessions)
            )
        }

        executions = []
        for session in sessions:
            activity_id = None
            row = stored.get(session.date)
            if row:
                activity_id = int(row["activity_id"])
                streams = history.load_workout_streams(user_id, row["source"], activity_id) or {}
            else:
                streams = {}

            if not streams.get("heartrate"):
                match = routes_strava._run(
                    user_id, lambda sync: sync.find_activity_matches_for_range([session])
                )
                activity = (match.get(session.date.isoformat()) or {}).get("activity") or {}
                if not activity.get("id"):
                    continue
                activity_id = int(activity["id"])
                streams = routes_strava._run(user_id, lambda sync: sync.get_activity_streams(activity_id))

            heart_rates = streams.get("heartrate")
            if not heart_rates or activity_id is None:
                continue

            execution = intensity.read_execution(
                activity_id=activity_id,
                day=session.date,
                title=session.title,
                # The same load vocabulary the fuelling module already classifies by, so
                # "easy" means one thing across the app rather than three.
                intent=nutrition.classify_load(session),
                heart_rates=heart_rates,
                times=streams.get("time"),
                zones=zones,
                cadences=streams.get("cadence"),
                speeds=streams.get("velocity_smooth"),
            )
            if execution is not None:
                executions.append(execution)

        return schemas.ExecutionBlockResponse.from_models(zones, intensity.read_block(executions), executions)

    key = (payload.date_key(), len(payload.sessions))
    return await run_in_threadpool(
        lambda: cache.get_or_call("coach:execution", user_id, key, TTL_COACH_EXECUTION, compute, refresh=refresh)
    )


# ---- the coach plan ------------------------------------------------------------------------

# How far back the diagnosis looks. Long enough for a distribution to be a habit rather
# than a phase, short enough to still describe the athlete as they are now.
PLAN_LOOKBACK_DAYS = 365


class _NoZones(Exception):
    """No threshold to anchor on -- raised out of the cached computation so it is not stored."""


def coach_state(
    user_id: str, days: int = PLAN_LOOKBACK_DAYS, refresh: bool = False
) -> tuple[intensity.Zones, prescription.CoachPlan | None] | None:
    """How this athlete actually trains, as models: zones, and the plan read off the
    stored history (None when there is no block to read). None without zones.

    Shared by `/coach/plan` and the plan generator, which needs the same pace profile:
    one pass over the streams, cached, whoever asks first.
    """

    def compute() -> tuple[intensity.Zones, prescription.CoachPlan | None]:
        zones = _zones(user_id)
        if zones is None:
            raise _NoZones

        today = date.today()
        executions: list[intensity.SessionExecution] = []
        histogram: dict[int, float] = {}
        samples: list[tuple[float | None, float | None]] = []

        # Running only, filtered in SQL: the zones are anchored on a running threshold,
        # so every other sport would be decoded here only to be dropped by `read_block`.
        for row, streams in history.streams_between(
            user_id, today - timedelta(days=days), today, intensity.RUNNING_SPORTS
        ):
            if not streams.get("heartrate"):
                continue

            execution = intensity.read_execution(
                activity_id=int(row["activity_id"]),
                day=row["day"],
                title=row["title"] or "Seduta",
                # Without an imported plan there is no stated intent, and inventing one
                # would be the app marking its own homework. The block still answers
                # "quanto del tuo tempo è davvero facile", which is a question about time
                # and needs no intent -- but no session is judged against a plan it never had.
                intent=intensity.NO_INTENT,
                sport=row["sport"],
                heart_rates=streams["heartrate"],
                times=streams.get("time"),
                zones=zones,
                cadences=streams.get("cadence"),
                speeds=streams.get("velocity_smooth"),
            )
            if execution is None:
                continue
            executions.append(execution)
            histogram = intensity.merge_histograms(
                [histogram, intensity.heart_rate_histogram(streams["heartrate"], streams.get("time"))]
            )
            samples.extend(
                paces.samples_from_streams(streams, near=(zones.aerobic_hr, zones.threshold_hr))
            )

        block = intensity.read_block(executions)
        if block is None:
            return zones, None

        overrides = athlete.get_settings(user_id)["zone_overrides"]
        profile = paces.build_profile(
            samples, aerobic_hr=zones.aerobic_hr, threshold_hr=zones.threshold_hr,
            manual_bounds=overrides["pace_upper_sec_per_km"],
        )
        return zones, prescription.CoachPlan(
            zones=zones,
            block=block,
            profile=profile,
            prescriptions=prescription.prescribe(block, zones, profile, today=today),
            sensitivity=(
                intensity.threshold_sensitivity(histogram, zones.threshold_hr) if zones.source != "manual" else []
            ),
        )

    # Keyed on the stored streams as well as the range, so a run that syncs shows up on
    # the next view rather than whenever the TTL happens to lapse.
    key = (days, history.streams_version(user_id))
    try:
        return cache.get_or_call("coach:plan", user_id, key, TTL_COACH_PLAN, compute, refresh=refresh)
    except _NoZones:
        # Not cached: `lactate_threshold` degrades a timeout or a rate limit to "no
        # estimate", and caching that would hide real zones for the whole TTL.
        return None


@router.get("/coach/plan", response_model=schemas.CoachPlanResponse)
async def coach_plan(
    # Bounded: every distinct value is its own cache entry and its own full read of the
    # history, and nothing on the screen asks for more than two years.
    days: int = Query(PLAN_LOOKBACK_DAYS, ge=28, le=730),
    refresh: bool = False,
    user_id: str = Depends(current_user_id),
) -> schemas.CoachPlanResponse:
    """How this athlete actually trains, and the sessions that would change it.

    Reads the stored history and nothing else -- no imported plan required, which is the
    point: the diagnosis is about what was *done*, and the plan file only ever says what
    was intended. It was the missing piece that made the execution screen unusable for
    an account training off the Garmin calendar.
    """
    state = await run_in_threadpool(coach_state, user_id, days, refresh)
    if state is None:
        return schemas.CoachPlanResponse(zones=None)
    zones, plan = state
    if plan is None:
        return schemas.CoachPlanResponse(zones=schemas.ZonesOut.from_model(zones))
    return schemas.CoachPlanResponse.from_model(plan)
