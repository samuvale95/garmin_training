"""FastAPI app: CORS, error mapping, and route registration.

This module owns zero business logic -- see routes_plan.py/routes_garmin.py/
routes_body.py for the thin adapters, and service.py/garmin_sync.py/body_insights.py
for the actual logic they call.
"""

from __future__ import annotations

import os
import time
import re
import threading

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .. import account, admins, athlete, checkin, credits, db, garmin_push, history, interactions, move_check, plan_adaptation, plan_store, programs
from ..agents import store as agent_store
from ..garmin_sync import GarminRateLimitError, GarminSyncError
from ..parser import TrainingPlanValidationError
from ..strava_sync import StravaAuthError
from . import garmin_session, schemas, user_tokenstore
from .auth import AuthError, current_claims, current_user_id
from . import cache as cache_module
from .cache import cache
from .routes_body import router as body_router
from .routes_checkin import router as checkin_router
from .routes_coach import router as coach_router
from .routes_garmin import router as garmin_router
from .routes_history import router as history_router
from .routes_profile import router as profile_router
from .routes_account import router as account_router
from .routes_nutrition import router as nutrition_router
from .routes_plan import router as plan_router
from .routes_programs import router as programs_router
from .routes_strava import router as strava_router
from .routes_summary import router as summary_router
from .routes_progress import router as progress_router
from .routes_energy import router as energy_router
from .routes_events import router as events_router
from .routes_agents import cron_router as agents_cron_router
from .routes_agents import router as agents_router
from . import keepalive
from .routes_batch import router as batch_router
from .routes_diagnostics import router as diagnostics_router

# The CLI (cli.py) calls this too, but `uvicorn training_plan.api:app` never goes
# through cli.py -- without this, GARMIN_EMAIL/GARMIN_PASSWORD/STRAVA_* in a local
# .env file are silently invisible to the server, only to shells that happen to
# export them some other way.
load_dotenv()

# Every "today" in this codebase is `date.today()`, i.e. the process's local date, and the
# host runs in UTC: between midnight and 1-2 am in Italy the server still thought it was
# yesterday -- Oggi, check-ins, nutrition and the Garmin push window all on the wrong day.
# The users are in one time zone, so the process adopts it. PASSO_TZ overrides.
os.environ["TZ"] = os.getenv("PASSO_TZ", "Europe/Rome")
time.tzset()

app = FastAPI(title="Passo training API")

allowed_origins = os.getenv("PASSO_WEB_ORIGIN", "http://localhost:3000").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["x-tracking-disabled"],
)


# Writes that change the plan -- an edit, a move, a deletion, a short variant, a new or
# reactivated program, an applied adaptation (including one applied automatically by
# the check Oggi runs on open). After any of them succeeds the Garmin
# calendar is brought in line in the background (`garmin_push`), so nobody has to
# remember a sync screen. Everything else under /plan (diff, sync, validate, parse,
# previews) is read-like and left alone.
_PLAN_WRITES = re.compile(
    r"^/plan(/sessions(/[^/]+(/toggle-short)?)?|/[^/]+/toggle-active|/[^/]+|/adaptation/[^/]+/[^/]+"
    r"|/adaptation/check|/generate|/move-decisions|/drafts/[^/]+/activate)?$"
)
# Single-segment paths under /plan that read or preview rather than change the plan
# (`DELETE /plan/{plan_id}` is the one single-segment write the pattern is there for).
_PLAN_READS = {"diff", "sync", "validate", "parse", "move-check", "check-session", "session-variant",
               "constraints", "drafts", "skeleton", "export", "goal-fit", "goal-prediction"}


def _is_plan_write(method: str, path: str) -> bool:
    if method not in ("POST", "PUT", "PATCH", "DELETE") or not _PLAN_WRITES.match(path):
        return False
    parts = path.strip("/").split("/")
    return not (len(parts) == 2 and parts[1] in _PLAN_READS)


@app.middleware("http")
async def _push_plan_to_garmin(request: Request, call_next):
    response = await call_next(request)
    if 200 <= response.status_code < 300 and _is_plan_write(request.method, request.url.path):
        try:
            user_id = current_claims(authorization=request.headers.get("authorization"))["sub"]
        except Exception:  # noqa: BLE001 - no user, nothing to push for
            return response
        try:
            pending = [s["session_id"] for s in garmin_push.status(user_id)["sessions"]]
            garmin_push.mark_pending(user_id, pending)
            threading.Thread(
                target=garmin_push.run_for,
                args=(user_id, lambda work: garmin_session.run(user_id, work)),
                daemon=True,
            ).start()
        except Exception as exc:  # noqa: BLE001 - the plan save has already succeeded
            garmin_push.record_run_error(user_id, exc)
    return response


@app.on_event("startup")
def _ensure_schema() -> None:
    """Create the food-log and credential tables if this is a fresh database.
    Idempotent (`CREATE TABLE IF NOT EXISTS`) and cheap enough to run once per process
    start rather than gating it behind a separate migration step for a two-table app."""
    db.ensure_schema()
    user_tokenstore.ensure_schema()
    # Daytime self-ping so the free Render service does not sleep (see keepalive.py).
    keepalive.start()
    # The stored history too: readers filter on columns its migration adds, so it has to
    # have run before the first request, not whenever a backfill next happens.
    history.ensure_schema()
    # After db's: it adds a column to `user_plan` and moves each plan's sessions out of it.
    plan_store.ensure_schema()
    programs.ensure_schema()
    checkin.ensure_schema()
    move_check.ensure_schema()
    plan_adaptation.ensure_schema()
    interactions.ensure_schema()
    agent_store.ensure_schema()
    admins.ensure_schema()
    garmin_push.ensure_schema()
    cache_module.ensure_schema()
    athlete.ensure_schema()
    credits.ensure_schema()
    account.ensure_schema()
    # Raw interaction events live 60 days; trimming at startup is enough for a one-person app.
    try:
        interactions.purge_old()
    except Exception:
        pass


@app.exception_handler(AuthError)
async def _auth_error_handler(request: Request, exc: AuthError) -> JSONResponse:
    return JSONResponse(
        status_code=401,
        content=schemas.ErrorResponse(category="auth_failed", message=str(exc)).model_dump(),
    )


@app.exception_handler(TrainingPlanValidationError)
async def _validation_error_handler(request: Request, exc: TrainingPlanValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content=schemas.ErrorResponse(
            category="validation_failed", message="Training plan is invalid", details=exc.errors
        ).model_dump(),
    )


@app.exception_handler(GarminRateLimitError)
async def _rate_limit_handler(request: Request, exc: GarminRateLimitError) -> JSONResponse:
    return JSONResponse(
        status_code=429,
        content=schemas.ErrorResponse(
            category="rate_limited",
            message=str(exc),
            retry_after_seconds=exc.retry_after_seconds,
        ).model_dump(),
    )


@app.exception_handler(GarminSyncError)
async def _garmin_error_handler(request: Request, exc: GarminSyncError) -> JSONResponse:
    return JSONResponse(
        status_code=401,
        content=schemas.ErrorResponse(category="auth_failed", message=str(exc)).model_dump(),
    )


@app.exception_handler(StravaAuthError)
async def _strava_auth_error_handler(request: Request, exc: StravaAuthError) -> JSONResponse:
    return JSONResponse(
        status_code=401,
        content=schemas.ErrorResponse(category="auth_failed", message=str(exc)).model_dump(),
    )


@app.exception_handler(Exception)
async def _unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=500,
        content=schemas.ErrorResponse(category="server_error", message=str(exc)).model_dump(),
    )


# Every route in these routers needs a signed-in caller -- `/health` is the one
# deliberate exception, checked by hosting platforms before any user ever gets there.
# The dependency's return value (the user id) isn't consumed at this level; handlers
# that need it declare their own `Depends(current_user_id)` parameter, which FastAPI
# resolves from the same per-request cache rather than re-verifying the token twice.
_auth_gate = [Depends(current_user_id)]
app.include_router(programs_router)
app.include_router(plan_router, tags=["plan"], dependencies=_auth_gate)
app.include_router(garmin_router, tags=["garmin"], dependencies=_auth_gate)
app.include_router(body_router, tags=["body"], dependencies=_auth_gate)
app.include_router(strava_router, tags=["strava"], dependencies=_auth_gate)
app.include_router(nutrition_router, tags=["nutrition"], dependencies=_auth_gate)
app.include_router(coach_router, tags=["coach"], dependencies=_auth_gate)
app.include_router(history_router, tags=["history"], dependencies=_auth_gate)
app.include_router(profile_router, tags=["profile"], dependencies=_auth_gate)
app.include_router(account_router, tags=["account"], dependencies=_auth_gate)
app.include_router(checkin_router, tags=["checkin"], dependencies=_auth_gate)
app.include_router(summary_router, tags=["summary"], dependencies=_auth_gate)
app.include_router(progress_router, tags=["progress"], dependencies=_auth_gate)
app.include_router(energy_router, tags=["energy"], dependencies=_auth_gate)
app.include_router(events_router, tags=["events"], dependencies=_auth_gate)
app.include_router(agents_router, tags=["agents"], dependencies=_auth_gate)
# Not JWT-gated: the scheduler has no user session. Guarded by AGENTS_CRON_SECRET instead.
app.include_router(agents_cron_router, tags=["agents"])
# Not JWT-gated either: read-only summaries for maintenance, behind PASSO_DIAGNOSTICS_TOKEN.
app.include_router(diagnostics_router, tags=["diagnostics"])
app.include_router(batch_router, tags=["batch"], dependencies=_auth_gate)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@app.post("/cache/clear")
async def clear_cache(user_id: str = Depends(current_user_id)) -> dict:
    """Drop this user's cached reads, so their next request goes back to Garmin/Strava.

    This is the escape hatch behind the app's manual refresh: reads are cached for
    minutes at a time (see api/cache.py), which is what makes navigation instant, but
    the user must always have a way to say "no, ask again now". Scoped to the caller,
    not `cache.clear()`, now that the cache is shared by more than one person.
    """
    cache.invalidate_user(user_id)
    return {"cleared": True}
