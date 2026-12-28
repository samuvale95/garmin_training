"""Verifies the Supabase-issued JWT every REST request carries, and nothing else.

Personal MCP tokens are a separate credential, valid on `/mcp` only (`mcp_server.py`)
and refused here.

Newer Supabase projects (this one included) sign access tokens with a per-project
asymmetric key (ES256), not the legacy shared HS256 secret -- the project's JWKS
endpoint (`/auth/v1/.well-known/jwks.json`) only ever publishes public keys, and it
returned an EC key when this was wired up, which is what asymmetric signing looks
like. `PyJWKClient` fetches and caches that public key set, so verifying a token still
costs no per-request call to Supabase (only a cache refresh on an unrecognized `kid`,
e.g. after key rotation) while working with the key type this project actually uses.
"""

from __future__ import annotations

import logging
import os
import uuid

import jwt
from fastapi import Depends, Header

from .. import account
from ..mcp_tokens import TOKEN_PREFIX as MCP_TOKEN_PREFIX

# Supabase's default audience for access tokens; rejecting anything else keeps a token
# minted for a different purpose (e.g. a Supabase service-role key) from passing here.
SUPABASE_AUD = "authenticated"

# Every algorithm Supabase's signing keys may use across projects/rotations. The JWKS
# only ever contains the public half, so accepting this list is safe -- a token can
# only verify against a key that's actually published there.
_ALLOWED_ALGORITHMS = ["ES256", "RS256"]


DEV_TEST_PREFIX = "dev-test:"
DEV_TEST_SUB_PREFIX = "dev-test-"


def dev_test_claims(token: str) -> dict | None:
    """Local-only throwaway identities: `dev-test:<uuid4>` -> a fresh, never-admin user.

    Only honoured when `PASSO_DEV_TEST_USERS=1`; the id is a strict uuid4 so a guessed
    string can't alias another user. All user_id columns are TEXT, so the sub is used as is.
    """
    if os.getenv("PASSO_DEV_TEST_USERS") != "1" or not token.startswith(DEV_TEST_PREFIX):
        return None
    raw = token.removeprefix(DEV_TEST_PREFIX)
    try:
        parsed = uuid.UUID(raw)
    except ValueError:
        return None
    if parsed.version != 4 or str(parsed) != raw:
        return None
    return {"sub": f"{DEV_TEST_SUB_PREFIX}{raw}", "email": f"dev-test-{raw[:8]}@example.invalid"}


logger = logging.getLogger(__name__)


class AuthError(Exception):
    """Raised for a missing, malformed, or invalid Passo session."""


_jwks_client: jwt.PyJWKClient | None = None


def _jwks_client_instance() -> jwt.PyJWKClient:
    global _jwks_client
    if _jwks_client is None:
        url = os.getenv("SUPABASE_URL")
        if not url:
            raise RuntimeError("SUPABASE_URL is not configured")
        _jwks_client = jwt.PyJWKClient(f"{url.rstrip('/')}/auth/v1/.well-known/jwks.json")
    return _jwks_client


def current_claims(authorization: str | None = Header(default=None)) -> dict:
    """The verified identity behind this request's bearer token: `sub` and `email`.

    FastAPI caches a dependency per request, so `current_user_id` and
    `current_user_email` below share one verification.
    """
    # First, so that not even the development bypass lets an MCP token act as a session.
    if authorization and MCP_TOKEN_PREFIX in authorization:
        raise AuthError("Un token MCP vale solo per /mcp")
    # Local-dev escape hatch: skips Google sign-in entirely when there's no Supabase
    # project configured yet. Only kicks in when someone deliberately sets this var --
    # it must never be set in a deployed environment, since it accepts every request
    # unauthenticated as the same fixed user.
    dev_bypass_user_id = os.getenv("DEV_AUTH_BYPASS_USER_ID")
    if dev_bypass_user_id:
        return {"sub": dev_bypass_user_id, "email": os.getenv("DEV_AUTH_BYPASS_EMAIL")}

    if not authorization or not authorization.startswith("Bearer "):
        raise AuthError("Missing or malformed Authorization header")
    token = authorization.removeprefix("Bearer ").strip()
    # Local "Accedi in locale" user: only on a backend started with PASSO_DEV_TEST_USERS=1,
    # never on a deployed one (it was accepted unconditionally before).
    if token == "dev-athlete" and os.getenv("PASSO_DEV_TEST_USERS") == "1":
        return {"sub": "dev-athlete", "email": None}

    dev_test = dev_test_claims(token)
    if dev_test:
        return dev_test

    try:
        signing_key = _jwks_client_instance().get_signing_key_from_jwt(token)
        payload = jwt.decode(token, signing_key.key, algorithms=_ALLOWED_ALGORITHMS, audience=SUPABASE_AUD)
    except jwt.PyJWKClientError as exc:
        logger.warning("Chiave di firma non risolta: %s", type(exc).__name__)
        raise AuthError("Could not resolve signing key") from exc
    except jwt.InvalidTokenError as exc:
        logger.info("Sessione rifiutata: %s", type(exc).__name__)
        raise AuthError("Invalid session") from exc

    user_id = payload.get("sub")
    if not isinstance(user_id, str) or not user_id:
        raise AuthError("Token has no subject")
    if account.is_deleted(user_id):
        raise account.AccountDeleted()
    email = payload.get("email")
    return {"sub": user_id, "email": email if isinstance(email, str) and email else None}


def current_user_id(claims: dict = Depends(current_claims)) -> str:
    """The Supabase user id (`sub`) behind this request's bearer token.

    Every gated route depends on this, so an anonymous or forged request never reaches
    a handler at all -- there is no per-route auth check to forget.
    """
    return claims["sub"]


def current_user_email(claims: dict = Depends(current_claims)) -> str | None:
    """The signed-in user's email, lowercased, as Supabase signed it into the token --
    never as the client claims it. None for the dev identities."""
    email = claims.get("email")
    return email.strip().lower() if email else None
