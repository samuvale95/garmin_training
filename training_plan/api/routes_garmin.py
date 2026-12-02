"""Garmin connection, calendar listing, and deletion endpoints."""

from __future__ import annotations

import json
import logging
import threading
import time
from datetime import date

from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool

from .. import garmin_push, service
from ..garmin_sync import ScheduledWorkout
from .auth import current_user_id
from .routes_agents import require_admin
from . import garmin_session, schemas
from .cache import (
    TTL_GARMIN_ACTIVITIES,
    TTL_GARMIN_DEVICE,
    TTL_GARMIN_PROFILE,
    TTL_GARMIN_WORKOUT_SESSION,
    TTL_GARMIN_WORKOUTS,
    cache,
    invalidate_calendar,
    range_ttl,
)

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/garmin/connect", response_model=schemas.ConnectResponse)
async def connect(
    payload: schemas.ConnectRequest, user_id: str = Depends(current_user_id)
) -> schemas.ConnectResponse:
    prompt_mfa = (lambda: payload.mfa_code) if payload.mfa_code else None
    outcome = await run_in_threadpool(
        garmin_session.connect, user_id, payload.email, payload.password, prompt_mfa
    )
    if outcome == "mfa_required":
        return schemas.ConnectResponse(connected=False, mfa_required=True)
    cache.invalidate_user(user_id)  # a different account may be behind this token
    return schemas.ConnectResponse(connected=True, mfa_required=False)


@router.post("/garmin/connect/mfa", response_model=schemas.ConnectResponse)
async def connect_mfa(
    payload: schemas.ConnectMfaRequest, user_id: str = Depends(current_user_id)
) -> schemas.ConnectResponse:
    await run_in_threadpool(garmin_session.complete_mfa, user_id, payload.mfa_code)
    cache.invalidate_user(user_id)
    return schemas.ConnectResponse(connected=True, mfa_required=False)


@router.get("/garmin/status", response_model=schemas.GarminStatusResponse)
async def status(user_id: str = Depends(current_user_id)) -> schemas.GarminStatusResponse:
    result = await run_in_threadpool(garmin_session.status, user_id)
    return schemas.GarminStatusResponse(**result)


@router.get("/garmin/device", response_model=schemas.DeviceInfoResponse)
async def device(refresh: bool = False, user_id: str = Depends(current_user_id)) -> schemas.DeviceInfoResponse:
    result = await run_in_threadpool(
        lambda: cache.get_or_call(
            "garmin:device",
            user_id,
            None,
            TTL_GARMIN_DEVICE,
            lambda: garmin_session.run(user_id, lambda sync: sync.device_info()),
            refresh=refresh,
        )
    )
    return schemas.DeviceInfoResponse(**result)


@router.get("/garmin/profile", response_model=schemas.AthleteProfileResponse)
async def profile(
    refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.AthleteProfileResponse:
    result = await run_in_threadpool(
        lambda: cache.get_or_call(
            "garmin:profile",
            user_id,
            None,
            TTL_GARMIN_PROFILE,
            lambda: garmin_session.run(user_id, lambda sync: sync.user_profile()),
            refresh=refresh,
        )
    )
    return schemas.AthleteProfileResponse(**result)


@router.post("/garmin/disconnect", response_model=schemas.DisconnectResponse)
async def disconnect(user_id: str = Depends(current_user_id)) -> schemas.DisconnectResponse:
    await run_in_threadpool(garmin_session.disconnect, user_id)
    cache.invalidate_user(user_id)
    return schemas.DisconnectResponse(connected=False)


@router.get("/garmin/workouts", response_model=schemas.WorkoutsResponse)
async def workouts(
    start: date, end: date, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.WorkoutsResponse:
    result = await run_in_threadpool(
        lambda: cache.get_or_call(
            "garmin:workouts",
            user_id,
            (start, end),
            range_ttl(end, TTL_GARMIN_WORKOUTS),
            lambda: garmin_session.run(user_id, lambda sync: service.list_workouts(start, end, sync=sync)),
            refresh=refresh,
        )
    )

    # A workout moved on Garmin Connect moves its plan session too -- matched by the
    # workout id the push remembered, never by title (see garmin_push.pull_moves).
    try:
        await run_in_threadpool(garmin_push.pull_moves, user_id, result)
    except Exception:  # noqa: BLE001 - reading the calendar must not fail because of this
        logger.warning("pulling Garmin moves into the plan failed", exc_info=True)

    return schemas.WorkoutsResponse(workouts=[schemas.ScheduledWorkoutOut.from_model(w) for w in result])


@router.get("/garmin/workouts/{workout_id}/session", response_model=schemas.TrainingSessionOut)
async def workout_session(
    workout_id: int,
    date: date,
    sport: str,
    title: str,
    refresh: bool = False,
    user_id: str = Depends(current_user_id),
) -> schemas.TrainingSessionOut:
    result = await run_in_threadpool(
        lambda: cache.get_or_call(
            "garmin:workout-session",
            user_id,
            (workout_id, date, sport, title),
            range_ttl(date, TTL_GARMIN_WORKOUT_SESSION),
            lambda: garmin_session.run(
                user_id, lambda sync: service.get_workout_session(workout_id, date, sport, title, sync=sync)
            ),
            refresh=refresh,
        )
    )
    return schemas.TrainingSessionOut.from_model(result)


@router.get("/garmin/activities", response_model=schemas.ActivitiesResponse)
async def activities(
    start: date, end: date, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.ActivitiesResponse:
    result = await run_in_threadpool(
        lambda: cache.get_or_call(
            "garmin:activities",
            user_id,
            (start, end),
            range_ttl(end, TTL_GARMIN_ACTIVITIES),
            lambda: garmin_session.run(user_id, lambda sync: service.list_activities(start, end, sync=sync)),
            refresh=refresh,
        )
    )
    return schemas.ActivitiesResponse(activities=[schemas.CompletedActivityOut.from_model(a) for a in result])


@router.post("/garmin/deletions/preview", response_model=schemas.DeletionPreviewResponse)
async def deletion_preview(
    payload: schemas.DeletionPreviewRequest, user_id: str = Depends(current_user_id)
) -> schemas.DeletionPreviewResponse:
    preview = await run_in_threadpool(
        lambda: garmin_session.run(
            user_id,
            lambda sync: service.preview_deletion(
                payload.start, payload.end, payload.sport, payload.title_match, sync=sync
            ),
        )
    )
    return schemas.DeletionPreviewResponse(
        selected=[schemas.ScheduledWorkoutOut.from_model(w) for w in preview.selected]
    )


@router.post("/garmin/deletions/apply", response_model=schemas.DeletionApplyResponse)
async def deletion_apply(
    payload: schemas.DeletionApplyRequest, user_id: str = Depends(current_user_id)
) -> schemas.DeletionApplyResponse:
    def _run(sync) -> list:
        selected = [
            ScheduledWorkout(
                scheduled_workout_id=w.scheduled_workout_id,
                workout_id=w.workout_id,
                date=w.date,
                sport=w.sport,
                title=w.title,
            )
            for w in payload.workouts
        ]
        return sync.delete_all(selected)

    results = await run_in_threadpool(lambda: garmin_session.run(user_id, _run))
    invalidate_calendar(user_id)
    return schemas.DeletionApplyResponse(
        results=[
            schemas.DeleteResultOut(
                workout=schemas.ScheduledWorkoutOut.from_model(r.workout), success=r.success, error=r.error
            )
            for r in results
        ]
    )


@router.post("/garmin/workouts/reschedule", response_model=schemas.RescheduleResultOut)
async def reschedule_workout(
    payload: schemas.RescheduleWorkoutRequest, user_id: str = Depends(current_user_id)
) -> schemas.RescheduleResultOut:
    def _run(sync):
        workout = ScheduledWorkout(
            scheduled_workout_id=payload.workout.scheduled_workout_id,
            workout_id=payload.workout.workout_id,
            date=payload.workout.date,
            sport=payload.workout.sport,
            title=payload.workout.title,
        )
        res = sync.reschedule_workout(workout, payload.new_date)
        if res.success:
            # If the user has a stored plan session corresponding to this workout, update its date too
            try:
                from .. import plan_store
                stored = plan_store.list_sessions(user_id)
                for s in stored:
                    if s["date"] == payload.workout.date.isoformat() and s["title"].strip().lower() == payload.workout.title.strip().lower():
                        plan_store.update_session(user_id, s["id"], {"date": payload.new_date.isoformat()}, by_user=True)
                        break
            except Exception:
                pass
        return res

    result = await run_in_threadpool(lambda: garmin_session.run(user_id, _run))
    invalidate_calendar(user_id)
    return schemas.RescheduleResultOut.from_model(result)


# ---- automatic push of the plan to the Garmin calendar (see garmin_push) ----------------------

# How often opening the app may start a retry of what is pending or failed. The status
# read itself is one query; the retry is what costs Garmin calls.
PUSH_RETRY_EVERY_S = 5 * 60
_last_kick: dict[str, float] = {}


def _kick(user_id: str, *, force: bool = False) -> bool:
    now = time.monotonic()
    if not force and now - _last_kick.get(user_id, 0.0) < PUSH_RETRY_EVERY_S:
        return False
    _last_kick[user_id] = now
    try:
        threading.Thread(
            target=garmin_push.run_for,
            args=(user_id, lambda work: garmin_session.run(user_id, work)),
            daemon=True,
        ).start()
    except Exception as exc:  # noqa: BLE001 - visible in push status for retry
        garmin_push.record_run_error(user_id, exc)
        return False
    return True


@router.get("/garmin/push/status")
async def push_status(user_id: str = Depends(current_user_id)) -> dict:
    """Which plan sessions are on Garmin, on their way, or failed (with why)."""
    result = await run_in_threadpool(garmin_push.status, user_id)
    if not result["running"] and (result["counts"]["pending"] or result["counts"]["failed"] or result["run_error"]):
        result["running"] = _kick(user_id)
    return result


@router.post("/garmin/push/run")
async def push_run(user_id: str = Depends(current_user_id)) -> dict:
    """The 'retry now' button: push whatever differs, without waiting for the next edit."""
    started = _kick(user_id, force=True)
    return {"started": started}


@router.get("/garmin/probe/workout-types")
async def probe_workout_types(user_id: str = Depends(require_admin)) -> dict:
    """Admin only, read-only: Garmin's workout codes as the account sees them. Logged too,
    so the result can be read from the server logs without screenshots."""
    result = await run_in_threadpool(garmin_session.run, user_id, lambda sync: sync.probe_workout_types())
    logger.warning("garmin probe workout-types: %s", json.dumps(result, default=str)[:20000])
    return result


@router.get("/garmin/probe/workout/{workout_id}")
async def probe_workout(workout_id: int, user_id: str = Depends(require_admin)) -> dict:
    """Admin only, read-only: one saved workout as Garmin stores it (e.g. one made by
    hand in Garmin Connect, to copy its exact shape)."""
    result = await run_in_threadpool(garmin_session.run, user_id, lambda sync: sync.workout_json(workout_id))
    logger.warning("garmin probe workout %s: %s", workout_id, json.dumps(result, default=str)[:20000])
    return result
