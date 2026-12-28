"""The v2 profile area: athlete data, settings, records, year stats, AI credits, and
account deletion -- thin adapters over `athlete.py`, `credits.py` and `account.py`.

Every route is behind the router-level auth gate (`app.py`) and takes the user id from
the verified token only; none accepts a user id from the request.
"""

from __future__ import annotations

import logging
from datetime import datetime

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from psycopg import Error
from psycopg_pool import PoolTimeout

from .. import account, athlete, credits, history, zone_recalibration
from . import garmin_session, routes_coach, schemas
from .auth import current_user_email, current_user_id
from .cache import TTL_PROFILE_LEVEL, cache

logger = logging.getLogger(__name__)

router = APIRouter()


def quota_response(exc: credits.QuotaExhausted) -> JSONResponse:
    """The 429 both AI-guarded endpoints answer with once the allowance is spent."""
    what = "il piano personalizzato di questo mese" if exc.kind == "plan" else "le modifiche AI di questa settimana"
    body = schemas.QuotaErrorResponse(
        kind=exc.kind,
        resets_at=exc.resets_at,
        message=f"Hai già usato {what}. I crediti si ricaricano il {exc.resets_at.date().strftime('%d/%m')}.",
    )
    return JSONResponse(status_code=429, content=body.model_dump(mode="json"))


# ---- athlete data -------------------------------------------------------------------------


@router.get("/profile/athlete", response_model=schemas.AthleteDataResponse)
async def get_athlete(user_id: str = Depends(current_user_id)) -> schemas.AthleteDataResponse:
    data = await run_in_threadpool(athlete.get_data, user_id)
    return schemas.AthleteDataResponse(athlete=schemas.AthleteDataOut(**data) if data else None)


@router.put("/profile/athlete", response_model=schemas.AthleteDataResponse)
async def put_athlete(
    payload: schemas.AthleteDataIn, user_id: str = Depends(current_user_id)
) -> schemas.AthleteDataResponse:
    data = payload.model_dump()
    for name in ("weekly_minutes", "recent_distance_km", "recent_seconds", "recent_date"):
        if name not in payload.model_fields_set:
            del data[name]
    versioned = "expected_updated_at" in payload.model_fields_set
    try:
        if versioned:
            saved = await run_in_threadpool(athlete.save_data, user_id, data,
                                            expected_updated_at=payload.expected_updated_at)
        else:
            saved = await run_in_threadpool(athlete.save_unversioned, user_id, data)
    except athlete.ProfileChanged:
        return JSONResponse(status_code=409, content={
            "code": "profile_changed", "category": "validation_failed", "details": [],
            "message": ("Il profilo è appena stato modificato altrove. Riprova." if versioned else
                        "Aggiorna la pagina e riprova: il profilo salvato non va sovrascritto."),
        })
    return schemas.AthleteDataResponse(athlete=schemas.AthleteDataOut(**saved))


# ---- settings -----------------------------------------------------------------------------


@router.get("/settings", response_model=schemas.UserSettingsOut)
async def get_settings(user_id: str = Depends(current_user_id)) -> schemas.UserSettingsOut:
    return schemas.UserSettingsOut(**await run_in_threadpool(athlete.get_settings, user_id))


@router.patch("/settings", response_model=schemas.UserSettingsOut)
async def patch_settings(
    payload: schemas.UserSettingsPatch, user_id: str = Depends(current_user_id)
) -> schemas.UserSettingsOut:
    patch = payload.model_dump(exclude_unset=True)
    return schemas.UserSettingsOut(**await run_in_threadpool(athlete.update_settings, user_id, patch))


def _zone_settings(user_id: str, settings: dict) -> schemas.ZoneSettingsOut:
    overrides = settings["zone_overrides"]
    hr = overrides["hr_upper_bpm"]
    pace = overrides["pace_upper_sec_per_km"]
    automatic_hr = routes_coach._automatic_zones(user_id) if hr is None else None
    estimated = routes_coach._estimated_zones(user_id) if pace is None else None
    automatic_pace = estimated.estimated_threshold_pace_sec if estimated else None
    return schemas.ZoneSettingsOut(
        hr=schemas.ZoneSettingOut(
            mode="manual" if hr is not None else "auto",
            bounds=zone_recalibration.automatic_hr_bounds(automatic_hr.threshold_hr) if automatic_hr else hr,
        ),
        pace=schemas.PaceZoneSettingOut(
            mode="manual" if pace is not None else "auto",
            bounds=zone_recalibration.automatic_pace_bounds(automatic_pace) if automatic_pace else pace,
        ),
    )


@router.get("/settings/zones", response_model=schemas.ZoneSettingsOut)
async def get_zones(user_id: str = Depends(current_user_id)) -> schemas.ZoneSettingsOut:
    return await run_in_threadpool(lambda: _zone_settings(user_id, athlete.get_settings(user_id)))


@router.patch("/settings/zones", response_model=schemas.ZoneSettingsOut)
async def patch_zones(
    payload: schemas.ZoneSettingsPatch, user_id: str = Depends(current_user_id),
) -> schemas.ZoneSettingsOut:
    def update() -> schemas.ZoneSettingsOut:
        patch = payload.model_dump(exclude_unset=True)
        if not patch:
            return _zone_settings(user_id, athlete.get_settings(user_id))
        settings = athlete.update_settings(user_id, {"zone_overrides": patch})
        cache.invalidate_user(user_id)
        return _zone_settings(user_id, settings)

    return await run_in_threadpool(update)


# ---- records and stats (read from the stored history, cached per activity version) ---------


@router.get("/profile/records", response_model=schemas.PersonalRecordsResponse)
async def get_records(user_id: str = Depends(current_user_id)) -> schemas.PersonalRecordsResponse:
    def compute() -> schemas.PersonalRecordsResponse:
        records = athlete.personal_records(user_id)
        return schemas.PersonalRecordsResponse(
            records={
                key: schemas.PersonalRecordOut(**record.__dict__) if record else None
                for key, record in records.items()
            }
        )

    def cached() -> schemas.PersonalRecordsResponse:
        return cache.get_or_call("profile:records", user_id, history.activities_version(user_id), TTL_PROFILE_LEVEL, compute)

    return await run_in_threadpool(cached)


@router.get("/profile/stats", response_model=schemas.ProfileStatsResponse)
async def get_stats(user_id: str = Depends(current_user_id)) -> schemas.ProfileStatsResponse:
    def compute() -> schemas.ProfileStatsResponse:
        return schemas.ProfileStatsResponse(**athlete.profile_stats(user_id, datetime.now(credits.TZ).date()).__dict__)

    def cached() -> schemas.ProfileStatsResponse:
        key = (datetime.now(credits.TZ).date(), history.activities_version(user_id))
        return cache.get_or_call("profile:stats", user_id, key, TTL_PROFILE_LEVEL, compute)

    return await run_in_threadpool(cached)


# ---- AI credits ---------------------------------------------------------------------------


@router.get("/credits", response_model=schemas.CreditsResponse)
async def get_credits(
    user_id: str = Depends(current_user_id), email: str | None = Depends(current_user_email)
) -> schemas.CreditsResponse:
    return schemas.CreditsResponse(**await run_in_threadpool(credits.summary, user_id, email))


# ---- account deletion ---------------------------------------------------------------------


@router.get("/account/export", response_model=schemas.AccountExportOut)
async def export_account(
    request: Request,
    user_id: str = Depends(current_user_id), email: str | None = Depends(current_user_email),
) -> JSONResponse:
    headers = {"Cache-Control": "no-store"}
    if request.url.hostname == "batch.internal":
        body = schemas.ErrorResponse(category="validation_failed", message="Apri direttamente l'esportazione.")
        return JSONResponse(status_code=422, content=body.model_dump(), headers=headers)
    try:
        snapshot = await run_in_threadpool(account.export_snapshot, user_id, email)
    except (Error, PoolTimeout, RuntimeError):
        body = schemas.ErrorResponse(category="dependency_unavailable", message="Esportazione temporaneamente indisponibile.")
        return JSONResponse(status_code=503, content=body.model_dump(), headers=headers)
    headers["Content-Disposition"] = 'attachment; filename="passo-export.json"'
    return JSONResponse(
        content=schemas.AccountExportOut.model_validate(snapshot).model_dump(mode="json"),
        headers=headers,
        media_type="application/json; charset=utf-8",
    )


@router.delete(
    "/account",
    response_model=schemas.DeleteAccountResponse,
    responses={code: {"model": schemas.AccountErrorResponse} for code in (409, 410, 422, 503)},
)
async def delete_account(
    payload: schemas.DeleteAccountRequest,
    user_id: str = Depends(current_user_id),
    email: str | None = Depends(current_user_email),
) -> schemas.DeleteAccountResponse | JSONResponse:
    try:
        result = await run_in_threadpool(account.delete_account, user_id, email, payload.confirm)
    except account.DeletionRefused as exc:
        body = schemas.AccountErrorResponse(code=exc.code, category="validation_failed", message=str(exc))
        return JSONResponse(status_code=exc.status, content=body.model_dump())
    # Process-held state for this user: cached reads and a half-finished Garmin login.
    # The rows are already gone; a failure here must not report the deletion as failed.
    garmin_session.forget(user_id)
    try:
        cache.invalidate_user(user_id)
    except Exception:  # noqa: BLE001
        logger.info("cache invalidation after account deletion failed", exc_info=True)
    return schemas.DeleteAccountResponse(**result)
