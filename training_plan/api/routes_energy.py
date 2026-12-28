"""Every activity and the day's energy (see `energy.py`): stored history plus Garmin."""

from __future__ import annotations

import logging
import time
from dataclasses import asdict
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from .. import db, energy, history, programs
from . import garmin_session, schemas
from .auth import current_user_id
from .cache import TTL_GARMIN_DAY_ENERGY, TTL_PAST_RANGE, cache
from .routes_nutrition import _resolve_profile, _resolve_weight

logger = logging.getLogger(__name__)

_BAD_FIELD = {
    "duration_min": "La durata deve essere un numero di minuti maggiore di zero, fino a 10.000.",
    "distance_km": "La distanza deve essere un numero non negativo, fino a 10.000 km.",
    "rpe": "Lo sforzo percepito va da 1 a 10.",
    "day": "La data non è valida.",
}


def _refused(status: int, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content=schemas.ErrorResponse(
        category="validation_failed", message=message).model_dump())


class _EnergyRoute(APIRoute):
    """A refused hand-entered workout is answered in words. The default answer repeats the
    input, which fails on Infinity and NaN: not numbers JSON can write back."""

    def get_route_handler(self):
        handler = super().get_route_handler()

        async def route(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as exc:
                if not self.path.startswith("/activities/manual"):
                    raise
                fields = [error["loc"][-1] for error in exc.errors()]
                return _refused(422, next((_BAD_FIELD[f] for f in fields if f in _BAD_FIELD), "Controlla i dati dell’attività."))

        return route


router = APIRouter(route_class=_EnergyRoute)

MAX_RANGE_DAYS = 62


class _NoGarminDay(Exception):
    """Raised out of the cached read so a failure is not stored."""


def garmin_day(user_id: str, day: date) -> energy.GarminDay | None:
    """Garmin's calories and steps for a day, cached; None when Garmin has none or fails."""

    def read() -> energy.GarminDay:
        stats = garmin_session.run(user_id, lambda sync: sync.client.get_stats(day.isoformat()))
        if not isinstance(stats, dict) or not stats.get("totalKilocalories"):
            raise _NoGarminDay
        return energy.GarminDay(
            total_kcal=stats.get("totalKilocalories"),
            active_kcal=stats.get("activeKilocalories"),
            bmr_kcal=stats.get("bmrKilocalories"),
            steps=stats.get("totalSteps"),
        )

    ttl = TTL_GARMIN_DAY_ENERGY if day >= date.today() else TTL_PAST_RANGE
    try:
        return cache.get_or_call("garmin:day-energy", user_id, day, ttl, read)
    except _NoGarminDay:
        return None
    except Exception:  # noqa: BLE001 - no Garmin day is the estimate, not an error
        logger.warning("garmin day energy unavailable, using the estimate", exc_info=True)
        return None


def _weight(user_id: str) -> float:
    from ..nutrition import REFERENCE_WEIGHT_KG

    weight, _ = _resolve_weight(user_id, None)
    return weight or REFERENCE_WEIGHT_KG


@router.get("/activities", response_model=schemas.ActivitiesListResponse)
async def list_activities(
    start: date = Query(...), end: date = Query(...), user_id: str = Depends(current_user_id)
) -> schemas.ActivitiesListResponse:
    """Every workout in the range, from the stored history: all sports, Garmin and
    Strava-only, a copy counted once, with calories and where they come from."""
    if end < start or (end - start).days > MAX_RANGE_DAYS:
        raise HTTPException(status_code=422, detail="Intervallo non valido")

    def run() -> schemas.ActivitiesListResponse:
        weight = _weight(user_id)
        rows = history.activities_between(user_id, start, end)
        sessions = programs.activity_sessions(user_id, start, end) if rows else {}
        return schemas.ActivitiesListResponse(
            activities=[
                schemas.StoredActivityOut(
                    activity_id=row["activity_id"], day=row["day"], **asdict(energy.activity_energy(row, weight)),
                    plan_session_id=sessions.get((row["source"], row["activity_id"])),
                    rpe=row.get("rpe"),
                    notes=row.get("notes"),
                )
                for row in rows
            ]
        )

    return await run_in_threadpool(run)


def _manual_values(payload: schemas.ManualActivityIn, weight: float) -> dict:
    """The row a hand-entered workout is stored as, the same when created and when edited."""
    family = history.sport_family(payload.sport)
    base_rate = energy.KCAL_PER_KG_PER_HOUR.get(family, energy.DEFAULT_KCAL_PER_KG_PER_HOUR)
    rpe_mult = max(0.5, min(1.5, 0.6 + 0.08 * (payload.rpe or 6)))
    return {
        "sport": payload.sport,
        "title": payload.title.strip() or energy.FAMILY_LABELS.get(family, family).capitalize(),
        "distance_km": payload.distance_km,
        "duration_min": payload.duration_min,
        "calories": round(base_rate * rpe_mult * weight * (payload.duration_min / 60.0)),
        "calories_source": "manual",
        "start_time": datetime.combine(payload.day, datetime.min.time().replace(hour=18)),
        "summary": {"rpe": payload.rpe, "notes": payload.notes, "manual": True},
    }


def _manual_response(activity_id: int, day: date, values: dict, weight: float) -> schemas.ManualActivityResponse:
    act = energy.activity_energy({"activity_id": activity_id, "day": day, **values}, weight)
    return schemas.ManualActivityResponse(activity=schemas.StoredActivityOut(
        activity_id=activity_id,
        day=day,
        **{**asdict(act), "source": "manual"},
        rpe=values["summary"]["rpe"],
        notes=values["summary"]["notes"],
    ))


@router.post("/activities/manual", response_model=schemas.ManualActivityResponse)
async def create_manual_activity(
    payload: schemas.ManualActivityIn, user_id: str = Depends(current_user_id)
) -> schemas.ManualActivityResponse:
    """Record an unclocked / manual workout (e.g. soccer, beach volley, gym) to give context."""

    def run() -> schemas.ManualActivityResponse:
        weight = _weight(user_id)
        activity_id = int(time.time() * 1000000) % 9000000000000000
        values = _manual_values(payload, weight)
        history.save_activity(user_id, "manual", activity_id, payload.day, values)
        return _manual_response(activity_id, payload.day, values, weight)

    return await run_in_threadpool(run)


@router.put("/activities/manual/{activity_id}", response_model=schemas.ManualActivityResponse)
async def update_manual_activity(
    activity_id: int, payload: schemas.ManualActivityIn, user_id: str = Depends(current_user_id)
):
    """Rewrite a hand-entered workout. Which session it ticks off is decided on read."""

    def run():
        weight = _weight(user_id)
        values = _manual_values(payload, weight)
        if history.update_manual_activity(user_id, activity_id, payload.day, values):
            return _manual_response(activity_id, payload.day, values, weight)
        # Only this user's rows are looked at: someone else's id is simply not found.
        if history.get_activity(user_id, activity_id):
            status, message = 409, "Questa attività arriva da Garmin o Strava: si può modificare solo lì."
        else:
            status, message = 404, "Attività manuale non trovata: potrebbe essere stata eliminata."
        return _refused(status, message)

    return await run_in_threadpool(run)


@router.delete("/activities/manual/{activity_id}", response_model=schemas.DeletePlanResponse)
async def delete_manual_activity_endpoint(
    activity_id: int, user_id: str = Depends(current_user_id)
):
    """Delete a manually entered activity."""

    def run():
        if history.delete_manual_activity(user_id, activity_id):
            return schemas.DeletePlanResponse(ok=True)
        if history.get_activity(user_id, activity_id):
            return _refused(404, "Questa attività arriva da Garmin o Strava: si può eliminare solo lì.")
        return _refused(404, "Attività manuale non trovata: è già stata eliminata.")

    return await run_in_threadpool(run)


@router.get("/energy/day", response_model=schemas.DayEnergyResponse)
async def day_energy(day: date | None = None, user_id: str = Depends(current_user_id)) -> schemas.DayEnergyResponse:
    target = day or date.today()

    def run() -> schemas.DayEnergyResponse:
        from ..nutrition import basal_metabolic_rate

        weight = _weight(user_id)
        totals = db.totals_for_date(user_id, target.isoformat())
        result = energy.day_energy(
            day=target,
            activities=history.activities_between(user_id, target, target),
            weight_kg=weight,
            bmr_kcal=basal_metabolic_rate(weight, _resolve_profile(user_id)),
            garmin=garmin_day(user_id, target),
            intake_kcal=totals.get("kcal") or 0.0,
            entries=totals.get("entries") or 0,
            now=datetime.now(),
        )
        return schemas.DayEnergyResponse.from_model(result)

    return await run_in_threadpool(run)
