"""Managing the personal MCP tokens. Signed-in web session only: `current_user_id` accepts
a Supabase token, and rejects MCP tokens, so a token can never mint another."""

from __future__ import annotations

import logging
from typing import Literal

from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from .. import mcp_tokens
from . import schemas
from .auth import current_user_id
from .mcp_server import mcp_url

logger = logging.getLogger(__name__)
router = APIRouter()

_NO_STORE = {"Cache-Control": "no-store"}


class TokenIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1, max_length=mcp_tokens.MAX_LABEL_LENGTH)
    scopes: list[Literal["read", "write", "activate"]] = Field(
        default_factory=lambda: list(mcp_tokens.DEFAULT_SCOPES), min_length=1, max_length=3
    )
    # Absent or null: the default lifetime.
    expires_at: AwareDatetime | None = None


def _error(status: int, category: str, message: str) -> JSONResponse:
    body = schemas.ErrorResponse(category=category, message=message).model_dump()
    return JSONResponse(status_code=status, content=body, headers=_NO_STORE)


async def _respond(work, status: int = 200) -> JSONResponse:
    try:
        content = await run_in_threadpool(work)
    except mcp_tokens.TokenError as exc:
        return _error(exc.status, "validation_failed", str(exc))
    except Exception:  # noqa: BLE001 - database details stay in the server log
        logger.exception("MCP token operation failed")
        return _error(503, "server_error", "Gestione dei token non disponibile. Riprova.")
    return JSONResponse(status_code=status, content=content, headers=_NO_STORE)


@router.get("/settings/mcp-tokens")
async def list_mcp_tokens(user_id: str = Depends(current_user_id)) -> JSONResponse:
    return await _respond(lambda: {"tokens": mcp_tokens.list_tokens(user_id)})


@router.post("/settings/mcp-tokens", status_code=201)
async def create_mcp_token(payload: TokenIn, user_id: str = Depends(current_user_id)) -> JSONResponse:
    def work() -> dict:
        meta, token = mcp_tokens.create_token(user_id, payload.label, payload.scopes, payload.expires_at)
        return {**meta, "token": token, "mcp_url": mcp_url()}

    return await _respond(work, status=201)


@router.delete("/settings/mcp-tokens/{token_id}")
async def revoke_mcp_token(token_id: str, user_id: str = Depends(current_user_id)) -> JSONResponse:
    return await _respond(lambda: {"revoked": True, "id": mcp_tokens.revoke_token(user_id, token_id)})
