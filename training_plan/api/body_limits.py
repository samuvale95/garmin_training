"""Bounds on request bodies, checked before anything decodes them.

The JSON twin of the limits `parser` puts on a YAML plan: bytes, nesting, number of
elements and number of sessions. JSON has no aliases, so nothing expands.
"""

from __future__ import annotations

import json
import re

import anyio
from starlette.datastructures import Headers
from starlette.responses import JSONResponse

from ..parser import MAX_SESSIONS, MAX_YAML_DEPTH, MAX_YAML_NODES

# A 2 MB plan grows in transit: string escapes, and the empty fields an editor sends back.
MAX_JSON_BYTES = 6 * 1024 * 1024
# A meal photo and its thumbnail (`routes_nutrition`) are the largest upload there is.
MAX_UPLOAD_BYTES = 14 * 1024 * 1024
# Closing quotes are optional so that a truncated document still scans in one pass.
_STRING = re.compile(rb'"[^"\\]*(?:\\.[^"\\]*)*"?', re.DOTALL)
_STRUCTURE = re.compile(rb"[\[\]{}]")


class _Refused(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status, self.message = status, message


def _too_large() -> _Refused:
    return _Refused(413, "Richiesta troppo grande")


def inspect_json(body: bytes) -> None:
    bare = _STRING.sub(b'""', body)
    if bare.count(b",") + bare.count(b"[") + bare.count(b"{") > MAX_YAML_NODES:
        raise _Refused(413, f"Richiesta troppo grande: più di {MAX_YAML_NODES} elementi")
    depth = 0
    for match in _STRUCTURE.finditer(bare):
        depth += 1 if match.group() in (b"[", b"{") else -1
        if depth > MAX_YAML_DEPTH:
            line = bare.count(b"\n", 0, match.start()) + 1
            raise _Refused(422, f"JSON oltre {MAX_YAML_DEPTH} livelli alla riga {line}")
    if b'"sessions"' not in body:
        return
    try:
        document = json.loads(body)
    except (ValueError, RecursionError):
        return  # the route says what is wrong with it
    sessions = document.get("sessions") if isinstance(document, dict) else None
    if isinstance(sessions, list) and len(sessions) > MAX_SESSIONS:
        raise _Refused(413, f"Sono ammesse al massimo {MAX_SESSIONS} sedute")


class BodyLimits:
    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or scope["method"] not in ("POST", "PUT", "PATCH", "DELETE"):
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        content_type = headers.get("content-type", "").lower()
        form = content_type.startswith(("multipart/", "application/x-www-form-urlencoded"))
        limit = MAX_UPLOAD_BYTES if form and scope["path"] != "/plan/parse" else MAX_JSON_BYTES
        try:
            declared = headers.get("content-length", "")
            if declared.isdigit() and int(declared) > limit:
                raise _too_large()
            chunks, size = [], 0
            while True:
                message = await receive()
                if message["type"] != "http.request":
                    return  # the client went away
                chunks.append(message.get("body", b""))
                size += len(chunks[-1])
                if size > limit:
                    raise _too_large()
                if not message.get("more_body"):
                    break
            body = b"".join(chunks)
            if body and not form:
                await anyio.to_thread.run_sync(inspect_json, body)
        except _Refused as exc:
            content = ({"error": exc.message} if scope["path"] == "/mcp" else
                       {"category": "validation_failed", "message": exc.message, "details": []})
            await JSONResponse(content, status_code=exc.status)(scope, receive, send)
            return

        delivered = False

        async def replay():
            nonlocal delivered
            if delivered:
                return await receive()
            delivered = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay, send)
