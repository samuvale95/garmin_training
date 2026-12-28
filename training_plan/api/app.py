"""FastAPI app: CORS, error mapping, and route registration.

This module owns zero business logic -- see routes_plan.py/routes_garmin.py/
routes_body.py for the thin adapters, and service.py/garmin_sync.py/body_insights.py
for the actual logic they call.
"""

from __future__ import annotations

import contextlib
import logging
import os
import re
import time

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg import Error as DatabaseError
from starlette.routing import Route

from .. import account, admins, athlete, checkin, credits, db, garmin_push, history, interactions, mcp_tokens, move_check, notifications, plan_adaptation, plan_store, programs, renewal
from ..agents import store as agent_store
from ..garmin_sync import GarminRateLimitError, GarminSyncError
from ..parser import TrainingPlanTooLarge, TrainingPlanValidationError
from . import garmin_session, mcp_server, schemas, user_tokenstore
from .auth import AuthError, current_user_id
from .body_limits import BodyLimits
from . import cache as cache_module
from .cache import cache
from .routes_body import router as body_router
from .routes_checkin import router as checkin_router
from .routes_coach import router as coach_router
from .routes_garmin import router as garmin_router
from .routes_history import router as history_router
from .routes_mcp_tokens import router as mcp_tokens_router
from .routes_notifications import router as notifications_router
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

logger = logging.getLogger(__name__)
# Connection strings, bearer and MCP tokens, JWTs and `key=value` secrets.
_SECRETS = re.compile(
    r"(?i)(?<=://)[^/@\s]+@|bearer\s+\S+|passo_[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+"
    r"|(?:password|secret|token|api_?key)[\"']?\s*[=:]\s*[\"']?[^\s\"',}]+"
)


@contextlib.asynccontextmanager
async def _lifespan(app: FastAPI):
    _ensure_schema()
    stop_renewal = renewal.start_background()
    try:
        # The MCP session manager needs a task group that lives as long as the app.
        async with mcp_server.endpoint.lifespan():
            yield
    finally:
        if stop_renewal:
            stop_renewal.set()


app = FastAPI(title="Passo training API", lifespan=_lifespan)

allowed_origins = os.getenv("PASSO_WEB_ORIGIN", "http://localhost:3000").split(",")
# Added first, so CORS wraps it and a refused body is still readable by the browser.
app.add_middleware(BodyLimits)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["x-tracking-disabled"],
)


def _ensure_schema() -> None:
    """Create the food-log and credential tables if this is a fresh database.
    Idempotent (`CREATE TABLE IF NOT EXISTS`) and cheap enough to run once per process
    start rather than gating it behind a separate migration step for a two-table app."""
    # Keep concurrent API boots from updating the same PostgreSQL catalog rows.
    # This lock is independent of every runtime writer and survives transaction pooling.
    with db.connect() as conn:
        conn.execute("SET LOCAL lock_timeout = '15s'")
        conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(current_schema() || ':api-startup', 0))")
        _migrate_schema()
    keepalive.start()


def _migrate_schema() -> None:
    db.ensure_schema()
    user_tokenstore.ensure_schema()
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
    mcp_tokens.ensure_schema()
    notifications.ensure_schema()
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
        status_code=413 if isinstance(exc, TrainingPlanTooLarge) else 422,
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
    status, category = 409, "auth_failed"
    if isinstance(exc, user_tokenstore.GarminCredentialsUnavailable):
        status, category = 503, "integration_unavailable"
    elif isinstance(exc, garmin_session.GarminRequestFailed):
        status, category = exc.status, exc.category
    return JSONResponse(
        status_code=status,
        content=schemas.ErrorResponse(category=category, message=str(exc)).model_dump(),
    )


@app.exception_handler(account.AccountDeleted)
async def _account_deleted_handler(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=410, content=schemas.AccountErrorResponse(
        code="account_deleted", category="validation_failed", message="Account eliminato."
    ).model_dump())


@app.exception_handler(DatabaseError)
async def _database_error_handler(request: Request, exc: DatabaseError) -> JSONResponse:
    if exc.sqlstate == account.ACCOUNT_DELETED_SQLSTATE:
        return await _account_deleted_handler(request, exc)
    if exc.sqlstate == account.ACCOUNT_DELETING_SQLSTATE:
        busy = account._busy()
        return JSONResponse(status_code=busy.status, content=schemas.AccountErrorResponse(
            code=busy.code, category="validation_failed", message=str(busy)
        ).model_dump())
    return await _unhandled_error_handler(request, exc)


@app.exception_handler(Exception)
async def _unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    # Nothing internal goes back: the exception is for the log, without its secrets.
    logger.error("Errore non gestito: %s %s %s: %s", request.method, request.url.path,
                 type(exc).__name__, _SECRETS.sub("***", str(exc))[:500])
    return JSONResponse(
        status_code=500,
        content=schemas.ErrorResponse(category="server_error", message="Errore interno. Riprova.").model_dump(),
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
app.include_router(mcp_tokens_router, tags=["mcp"], dependencies=_auth_gate)
app.include_router(notifications_router, tags=["notifications"], dependencies=_auth_gate)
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


# A route, not a mount: a mount would redirect `/mcp` to `/mcp/`. It authenticates itself
# with personal tokens, so it sits outside the Supabase gate.
app.router.routes.append(
    Route("/mcp", endpoint=mcp_server.endpoint, methods=["GET", "POST", "DELETE"], include_in_schema=False)
)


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
