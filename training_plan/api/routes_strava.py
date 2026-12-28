"""Strava connection, activity-match, and shoe-wear endpoints.

Thin adapters over `strava_sync.py`, following the same pattern as
`routes_garmin.py`: each handler builds a fresh `StravaSync()` -- now against a
per-user tokenstore materialized from Postgres, see `user_tokenstore.py` -- and runs
its (synchronous, blocking-I/O) call on a thread. Reads go through the shared TTL cache,
scoped per user -- they are the same handful of Strava calls the Oggi/Settimana screens
repeat constantly.
"""

from __future__ import annotations

import hashlib
import secrets

import httpx
from fastapi import APIRouter, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from psycopg import Error
from psycopg_pool import PoolTimeout
from pydantic import BaseModel

from ..strava_sync import StravaAuthError, StravaRateLimitError, StravaSync, StravaUnavailableError
from . import schemas
from .auth import current_user_id
from .cache import TTL_STRAVA_ATHLETE, TTL_STRAVA_MATCH, TTL_STRAVA_SHOES, cache
from .user_tokenstore import (
    clear_strava_states, consume_strava_state, materialized_strava_paths, save_strava_state,
)


def _failure(status: int, category: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content=schemas.ErrorResponse(category=category, message=message).model_dump(),
        headers={"Cache-Control": "no-store"},
    )


def _invalid_state() -> JSONResponse:
    return _failure(422, "validation_failed", "Autorizzazione Strava non valida o scaduta. Riprova dalle impostazioni.")


class _StravaRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def route(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError:
                if self.path != "/strava/connect":
                    raise
                return _invalid_state()
            except StravaRateLimitError:
                return _failure(429, "rate_limited", "Strava ha limitato le richieste. Riprova tra poco.")
            except (StravaUnavailableError, httpx.HTTPError, Error, PoolTimeout, OSError, RuntimeError):
                return _failure(503, "integration_unavailable", "Strava temporaneamente indisponibile.")
            except StravaAuthError:
                return _failure(409, "strava_not_connected", "Collega o ricollega Strava dalle impostazioni per continuare.")

        return route


router = APIRouter(route_class=_StravaRoute)

STRAVA_NAMESPACES = ("strava:match", "strava:matches", "strava:shoes", "strava:athlete")


def _payload_key(payload: BaseModel) -> str:
    """A short, exact cache key for a request body.

    The match result depends on every field of every session (steps drive the "planned"
    side), so the key is a digest of the serialized payload rather than a hand-picked
    subset that could silently collide after an edit.
    """
    return hashlib.sha1(payload.model_dump_json().encode()).hexdigest()


def _run(user_id: str, work):
    """One `StravaSync` call against `user_id`'s tokenstore, persisted back on the way
    out -- the Strava analogue of `garmin_session.run`."""
    with materialized_strava_paths(user_id) as (tokenstore, shoestore):
        return work(StravaSync(tokenstore=str(tokenstore), shoestore=str(shoestore)))


@router.get("/strava/authorize", response_model=schemas.StravaAuthorizeResponse)
async def authorize(
    request: Request, response: Response, user_id: str = Depends(current_user_id),
) -> schemas.StravaAuthorizeResponse | JSONResponse:
    if request.url.hostname == "batch.internal":
        return _failure(422, "validation_failed", "Apri direttamente l'autorizzazione Strava.")

    def issue() -> str:
        state = secrets.token_urlsafe(32)
        url = StravaSync().authorize_url(state=state)
        save_strava_state(user_id, state)
        return url

    try:
        url = await run_in_threadpool(issue)
    except StravaUnavailableError:
        return _failure(503, "integration_unavailable", "Il collegamento a Strava non è configurato.")
    response.headers["Cache-Control"] = "no-store"
    return schemas.StravaAuthorizeResponse(authorize_url=url)


@router.post("/strava/connect", response_model=schemas.StravaConnectResponse)
async def connect(
    payload: schemas.StravaConnectRequest, user_id: str = Depends(current_user_id)
) -> schemas.StravaConnectResponse | JSONResponse:
    def exchange() -> bool:
        if not consume_strava_state(user_id, payload.state):
            return False
        _run(user_id, lambda sync: sync.exchange_code(payload.code))
        return True

    try:
        valid = await run_in_threadpool(exchange)
    except StravaRateLimitError:
        raise
    except (StravaAuthError, KeyError, ValueError):
        return _failure(503, "integration_unavailable", "Scambio di autorizzazione Strava non riuscito. Riprova dalle impostazioni.")
    if not valid:
        return _invalid_state()
    cache.invalidate(STRAVA_NAMESPACES, user_id)  # a different athlete may be behind this token
    return schemas.StravaConnectResponse(connected=True)


@router.get("/strava/status", response_model=schemas.StravaStatusResponse)
async def status(user_id: str = Depends(current_user_id)) -> schemas.StravaStatusResponse:
    result = await run_in_threadpool(lambda: _run(user_id, lambda sync: sync.connection_status()))
    return schemas.StravaStatusResponse(**result)


@router.post("/strava/disconnect", response_model=schemas.StravaDisconnectResponse)
async def disconnect(user_id: str = Depends(current_user_id)) -> schemas.StravaDisconnectResponse:
    def unlink() -> None:
        clear_strava_states(user_id)
        _run(user_id, lambda sync: sync.disconnect())

    await run_in_threadpool(unlink)
    cache.invalidate(STRAVA_NAMESPACES, user_id)
    return schemas.StravaDisconnectResponse(connected=False)


@router.get("/strava/athlete", response_model=schemas.AthleteProfileResponse)
async def athlete(refresh: bool = False, user_id: str = Depends(current_user_id)) -> schemas.AthleteProfileResponse:
    result = await run_in_threadpool(
        lambda: cache.get_or_call(
            "strava:athlete",
            user_id,
            None,
            TTL_STRAVA_ATHLETE,
            lambda: _run(user_id, lambda sync: sync.athlete_profile()),
            refresh=refresh,
        )
    )
    return schemas.AthleteProfileResponse(**result)


@router.post("/strava/activity-match", response_model=schemas.StravaActivityMatchResponse)
async def activity_match(
    payload: schemas.StravaActivityMatchRequest, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.StravaActivityMatchResponse:
    session = payload.session.to_model()
    result = await run_in_threadpool(
        lambda: cache.get_or_call(
            "strava:match",
            user_id,
            _payload_key(payload),
            TTL_STRAVA_MATCH,
            lambda: _run(user_id, lambda sync: sync.find_activity_match(session)),
            refresh=refresh,
        )
    )
    return schemas.StravaActivityMatchResponse(**result)


@router.post("/strava/activity-matches", response_model=schemas.StravaActivityMatchesResponse)
async def activity_matches(
    payload: schemas.StravaActivityMatchesRequest, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.StravaActivityMatchesResponse:
    sessions = [s.to_model() for s in payload.sessions]
    results = await run_in_threadpool(
        lambda: cache.get_or_call(
            "strava:matches",
            user_id,
            _payload_key(payload),
            TTL_STRAVA_MATCH,
            lambda: _run(user_id, lambda sync: sync.find_activity_matches_for_range(sessions)),
            refresh=refresh,
        )
    )
    return schemas.StravaActivityMatchesResponse(
        matches={date_key: schemas.StravaActivityMatchResponse(**match) for date_key, match in results.items()}
    )


@router.get("/strava/shoes", response_model=schemas.ShoesResponse)
async def shoes(refresh: bool = False, user_id: str = Depends(current_user_id)) -> schemas.ShoesResponse:
    result = await run_in_threadpool(
        lambda: cache.get_or_call(
            "strava:shoes",
            user_id,
            None,
            TTL_STRAVA_SHOES,
            lambda: _run(user_id, lambda sync: sync.shoe_wear()),
            refresh=refresh,
        )
    )
    return schemas.ShoesResponse(shoes=[schemas.ShoeOut(**s) for s in result])


@router.post("/strava/shoes/{gear_id}/retire", response_model=schemas.RetireShoeResponse)
async def retire_shoe(gear_id: str, user_id: str = Depends(current_user_id)) -> schemas.RetireShoeResponse:
    await run_in_threadpool(lambda: _run(user_id, lambda sync: sync.retire_shoe(gear_id)))
    cache.invalidate(("strava:shoes",), user_id)
    return schemas.RetireShoeResponse(id=gear_id, retired=True)


@router.post("/strava/shoes/{gear_id}/unretire", response_model=schemas.RetireShoeResponse)
async def unretire_shoe(gear_id: str, user_id: str = Depends(current_user_id)) -> schemas.RetireShoeResponse:
    await run_in_threadpool(lambda: _run(user_id, lambda sync: sync.unretire_shoe(gear_id)))
    cache.invalidate(("strava:shoes",), user_id)
    return schemas.RetireShoeResponse(id=gear_id, retired=False)
