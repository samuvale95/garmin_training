"""Garmin connection, calendar listing, and deletion endpoints."""

from __future__ import annotations

import json
import logging
from datetime import date, datetime

from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from .. import garmin_push, linked_calendar, plan_store, programs, service
from ..garmin_sync import GarminMutationError, ScheduledWorkout, garmin_readonly
from .auth import current_user_id
from .routes_agents import require_admin
from . import garmin_session, schemas
from .jobs import SyncUnavailable, job_store
from .routes_plan import SessionOut, _planning_error, _sync_error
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


class GarminStatusResponse(schemas.GarminStatusResponse):
    needs_reconnect: bool = False
    last_push_at: datetime | None = None


@router.get("/garmin/status", response_model=GarminStatusResponse)
async def status(user_id: str = Depends(current_user_id)) -> GarminStatusResponse:
    def read():
        metadata = garmin_push.connection_metadata(user_id)
        return GarminStatusResponse(**garmin_session.status(user_id), last_push_at=metadata["last_push_at"])

    return await run_in_threadpool(read)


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
    # Outside the cache: a session can change while the calendar read is still good.
    linked = await run_in_threadpool(garmin_push.linked_sessions, user_id, result)

    return schemas.WorkoutsResponse(workouts=[
        schemas.CalendarWorkoutOut(**schemas.ScheduledWorkoutOut.from_model(w).model_dump(),
                                   passo_session_id=linked.get(w.scheduled_workout_id))
        for w in result])


@router.get("/garmin/workouts/{workout_id}/session", response_model=SessionOut)
async def workout_session(
    workout_id: int,
    date: date,
    sport: str,
    title: str,
    refresh: bool = False,
    user_id: str = Depends(current_user_id),
) -> SessionOut:
    linked = await run_in_threadpool(garmin_push.session_for_workout, user_id, workout_id)
    if linked is not None:
        return SessionOut.model_validate(linked)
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
    return SessionOut.from_model(result)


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
):
    selected = [ScheduledWorkout(**w.model_dump()) for w in payload.workouts]
    try:
        _writable()
        outcomes = await run_in_threadpool(
            linked_calendar.delete, user_id, selected, payload.confirm_external_ids,
            payload.confirm_passo_session_ids, garmin_session.run)
    except GarminMutationError as exc:
        return _mutation_error(exc)
    except plan_store.SessionNotFound:
        return _mutation_error(_changed())
    except programs.PlanningError as exc:
        return _planning_error(exc)

    invalidate_calendar(user_id)
    return schemas.DeletionApplyResponse(
        results=[
            schemas.DeleteResultOut(
                workout=schemas.ScheduledWorkoutOut.from_model(o.result.workout), success=o.result.success,
                error=o.result.error, passo_session_id=o.session_id, garmin_pending=o.pending, warning=o.warning,
            )
            for o in outcomes
        ]
    )


@router.post("/garmin/workouts/reschedule", response_model=schemas.RescheduleResultOut)
async def reschedule_workout(
    payload: schemas.RescheduleWorkoutRequest, user_id: str = Depends(current_user_id)
):
    workout = ScheduledWorkout(**payload.workout.model_dump())
    try:
        _writable()
        outcome = await run_in_threadpool(
            linked_calendar.move, user_id, workout, payload.new_date, payload.confirm_external_ids,
            payload.confirm_passo_session_ids, garmin_session.run)
    except GarminMutationError as exc:
        return _mutation_error(exc)
    except plan_store.SessionNotFound:
        return _mutation_error(_changed())
    except programs.PlanningError as exc:
        return _planning_error(exc)

    if outcome.session_id:
        invalidate_calendar(user_id)
        return schemas.RescheduleResultOut(
            workout=payload.workout, success=True, passo_session_id=outcome.session_id,
            garmin_pending=outcome.pending, warning=outcome.warning)
    if outcome.result.success:
        invalidate_calendar(user_id)
    return schemas.RescheduleResultOut.from_model(outcome.result)


def _writable() -> None:
    # Read-only mode changes nothing, in Passo either.
    if garmin_readonly():
        raise GarminMutationError(409, "read_only", "Modifiche Garmin disattivate in modalità di sola lettura")


def _changed() -> GarminMutationError:
    return GarminMutationError(409, "workout_changed", "Il calendario è cambiato. Aggiorna e riprova.")


def _mutation_error(exc: GarminMutationError) -> JSONResponse:
    body = schemas.ErrorResponse(category=exc.category, message=str(exc)).model_dump()
    if exc.workouts is not None:
        linked = getattr(exc, "linked", {})
        external = getattr(exc, "external", None)
        body["workouts"] = [
            {"workout_id": workout.workout_id, "title": workout.title, "date": workout.date.isoformat()}
            | ({"passo_session_id": linked[workout.scheduled_workout_id]}
               if workout.scheduled_workout_id in linked else {})
            | ({} if external is None else {"external": workout.scheduled_workout_id in external})
            for workout in exc.workouts
        ]
    return JSONResponse(status_code=exc.status, content=body)


@router.get("/garmin/push/status")
async def push_status(user_id: str = Depends(current_user_id)) -> dict:
    result = await run_in_threadpool(garmin_push.status, user_id)
    if not result["running"] and (result["counts"]["pending"] or result["counts"]["failed"] or result["run_error"]):
        result["running"] = job_store.retry(user_id)
    return result


@router.post("/garmin/push/run")
async def push_run(user_id: str = Depends(current_user_id)) -> dict:
    try:
        await run_in_threadpool(job_store.start, user_id)
    except SyncUnavailable as exc:
        return _sync_error(exc)
    return {"started": True}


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
