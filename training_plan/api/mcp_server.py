"""The MCP server at `/mcp`: Streamable HTTP, stateless, JSON responses.

An adapter only. Every rule about plans lives in `programs`; this module authenticates a
personal token, checks its scope and the shape of the arguments, and translates.

- The user id comes from the token, never from an argument.
- Drafts are proposals. Publishing one needs the `activate` scope and is refused when it
  would remove or replace sessions: those are confirmed by a person in the app.
- Errors are `{code, message, details}` with no internal detail.
"""

from __future__ import annotations

import contextlib
import json
import logging
import math
import os
import re
import time
from collections import Counter, deque
from collections.abc import Callable
from datetime import date, timedelta
from typing import Any
from urllib.parse import urlsplit

import anyio
import jsonschema
import mcp_types as types
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecurityMiddleware, TransportSecuritySettings
from starlette.requests import Request
from starlette.responses import JSONResponse

from .. import db, mcp_tokens, models, plan_store, programs
from .schemas import TrainingSessionIn

logger = logging.getLogger(__name__)

MAX_CONTENT_BYTES = 2_000_000
# The JSON-RPC envelope and string escaping come on top of the content limit.
MAX_REQUEST_BYTES = 4 * 1024 * 1024
MAX_SESSIONS = 2000
DEFAULT_RATE_PER_MINUTE = 120

_UUID_PATTERN = r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
_LOOPBACK = ("127.0.0.1", "localhost", "[::1]")
_SERVER_FIELDS = {"id", "plan_id", "locked", "acknowledge_insufficient_data"}


# ---- public address, Host and Origin -------------------------------------------------------


def public_base_url() -> str:
    """Where clients reach this API, from configuration only: request headers such as
    `X-Forwarded-Host` are whatever the caller says they are."""
    url = os.getenv("PASSO_API_PUBLIC_URL") or os.getenv("RENDER_EXTERNAL_URL") or "http://127.0.0.1:8000"
    return url.strip().rstrip("/")


def mcp_url() -> str:
    return f"{public_base_url()}/mcp"


def security_settings() -> TransportSecuritySettings:
    """Host must be the configured public one (or loopback, or listed in
    `PASSO_MCP_ALLOWED_HOSTS`), which defeats DNS rebinding. An `Origin`, sent only by
    browsers, must be the public API or a configured web origin."""
    public = urlsplit(public_base_url())
    default_port = {"http": 80, "https": 443}.get(public.scheme)
    hosts = [public.netloc]
    if public.port is None and default_port:
        hosts.append(f"{public.netloc}:{default_port}")
    elif public.port == default_port and public.hostname:
        hosts.append(public.netloc.rsplit(":", 1)[0])
    for name in _LOOPBACK:
        hosts += [name, f"{name}:*"]
    hosts += [h.strip() for h in os.getenv("PASSO_MCP_ALLOWED_HOSTS", "").split(",") if h.strip()]

    origins = [f"{public.scheme}://{host}" for host in hosts if host == public.netloc]
    web = os.getenv("PASSO_WEB_ORIGIN", "http://localhost:3000").split(",")
    origins += [o.strip().rstrip("/") for o in web if o.strip() and o.strip() != "*"]
    if public.hostname in ("127.0.0.1", "localhost", "::1"):
        origins += [f"http://{name}:*" for name in _LOOPBACK]
    return TransportSecuritySettings(allowed_hosts=hosts, allowed_origins=origins)


# ---- errors --------------------------------------------------------------------------------


class ToolFailure(Exception):
    def __init__(self, code: str, message: str, details: list[str] | None = None) -> None:
        super().__init__(message)
        self.code, self.message, self.details = code, message, details or []


def _detail(item: Any) -> str:
    """One line from a domain error detail: a string, a review issue or a Pydantic error."""
    if isinstance(item, dict):
        where = item.get("date") or ".".join(str(part) for part in item.get("loc", ()))
        text = str(item.get("message") or item.get("msg") or "Valore non valido")
        return f"{where}: {text}" if where else text
    return str(item)


def _details(value: Any) -> list[str]:
    if not value:
        return []
    items = value if isinstance(value, list) else [value]
    return [_detail(item)[:500] for item in items[:50]]


def _domain_failure(exc: programs.PlanningError) -> ToolFailure:
    code = {404: "not_found", 409: "conflict", 413: "too_large", 429: "rate_limited"}.get(exc.status, "invalid_input")
    return ToolFailure(code, str(exc), _details(exc.details))


# ---- domain adapter ------------------------------------------------------------------------
# The only calls into `programs` / `plan_store` / `db`.


def _list_programs(user_id: str) -> list[dict]:
    counts = Counter(session["plan_id"] for session in plan_store.list_sessions(user_id))
    return [
        {
            "id": plan.id,
            "name": plan.name,
            "is_active": bool(plan.is_active),
            "sports": [str(sport) for sport in plan.sports or []],
            "sessions_count": counts.get(plan.id, 0),
        }
        for plan in sorted(db.list_plans(user_id), key=lambda plan: plan.id)
    ]


def _program_sessions(user_id: str, plan_id: str) -> list[dict]:
    if plan_id not in {plan.id for plan in db.list_plans(user_id)}:
        raise ToolFailure("not_found", "Programma non trovato")
    return plan_store.list_sessions(user_id, plan_id)


def _compact(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _compact(item) for key, item in value.items() if item is not None}
    if isinstance(value, list):
        return [_compact(item) for item in value]
    return value


def _preview(draft: dict) -> dict:
    error = draft.get("error")
    if error and draft.get("source") == "ai":
        # A generation failure records the exception text, which is not for a client.
        error = {"message": "Generazione non riuscita. Riprova dall'app.", "details": []}
    elif error:
        error = {"message": str(error.get("message", "")), "details": _details(error.get("details"))}
    sessions = [
        _compact({key: value for key, value in session.items() if key not in _SERVER_FIELDS})
        for session in draft.get("sessions") or []
    ]
    return {
        "id": draft["id"],
        "revision": draft["revision"],
        "name": draft.get("name", ""),
        "kind": draft["kind"],
        "channel": draft["channel"],
        "status": draft["status"],
        "mode": draft.get("mode") or "new",
        "target_plan_id": draft.get("target_plan_id"),
        "sessions_count": len(sessions),
        "sessions": sessions,
        "error": error or None,
    }


def _preview_path(draft_id: str) -> str:
    return f"/week/programs/drafts/{draft_id}"


def _draft_output(draft: dict) -> dict:
    return {"draft": _preview(draft), "preview_path": _preview_path(draft["id"])}


# ---- tools ---------------------------------------------------------------------------------


def _example_yaml() -> str:
    first = date.today() + timedelta(days=7)
    second = first + timedelta(days=2)
    return f"""sessions:
  - date: {first.isoformat()}
    sport: running
    title: Ripetute 5x1 km
    priority: key
    steps:
      - type: warmup
        duration_type: time
        duration_value: 15
        target_pace: "6:15-5:50"
      - repeat: 5
        steps:
          - type: interval
            duration_type: distance
            duration_value: 1
            target_pace: "4:50-4:40"
          - type: recovery
            duration_type: time
            duration_value: 2
      - type: cooldown
        duration_type: time
        duration_value: 10
  - date: {second.isoformat()}
    sport: calisthenics
    title: Tirata e spinta
    steps:
      - repeat: 3
        steps:
          - type: interval
            exercise: PULL_UP
            reps: 6
          - type: rest
            duration_type: time
            duration_value: 2
"""


def _format_text() -> str:
    return f"""Documento YAML UTF-8 con una lista `sessions` (massimo {MAX_SESSIONS} sedute, {MAX_CONTENT_BYTES} byte).
Seduta: date (AAAA-MM-GG), sport ({" | ".join(models.SUPPORTED_SPORTS)}), title; facoltativi description,
priority (key | flexible), min_duration_minutes, pool_length (metri), short_variant {{title, steps}}, steps.
Passo: type ({" | ".join(models.SUPPORTED_STEP_TYPES)}), duration_type (time = minuti, distance = km, reps),
duration_value; facoltativi target_pace ("5:00" o "5:30-5:15", min/km), target_hr, target_power,
target_cadence ("140-155"), exercise (catalogo Garmin, es. PULL_UP), stroke, equipment, note.
Scorciatoie: `reps: 6` e `meters: 100`. Blocco ripetuto: repeat (2-99) e steps, non annidabile."""


def _page(items: list, args: dict) -> tuple[list, int | None]:
    offset, limit = args.get("offset", 0), args.get("limit", 50)
    end = offset + limit
    return items[offset:end], end if end < len(items) else None


def _list_programs_tool(principal: mcp_tokens.Principal, args: dict) -> dict:
    programs_page, next_offset = _page(_list_programs(principal.user_id), args)
    return {"programs": programs_page, "next_offset": next_offset}


def _list_sessions_tool(principal: mcp_tokens.Principal, args: dict) -> dict:
    sessions, next_offset = _page(_program_sessions(principal.user_id, args["plan_id"]), args)
    return {"sessions": [_compact(session) for session in sessions], "next_offset": next_offset}


def _new_draft(principal: mcp_tokens.Principal, args: dict, content: dict) -> dict:
    payload = {
        "name": args["name"],
        "source": "import",
        "mode": args.get("mode", "new"),
        "target_plan_id": args.get("target_plan_id"),
        "request_id": args.get("request_id"),
        **content,
    }
    return _draft_output(programs.create_draft(principal.user_id, payload, channel="mcp"))


def _create_yaml_tool(principal: mcp_tokens.Principal, args: dict) -> dict:
    # Size and alias expansion are bounded by the service's parser.
    return _new_draft(principal, args, {"original_yaml": args["yaml"]})


def _get_yaml_format_tool(_principal: mcp_tokens.Principal, _args: dict) -> dict:
    return {"format": _format_text(), "example": _example_yaml()}


def _create_sessions_tool(principal: mcp_tokens.Principal, args: dict) -> dict:
    return _new_draft(principal, args, {"sessions": args["sessions"]})


def _get_draft_tool(principal: mcp_tokens.Principal, args: dict) -> dict:
    return _draft_output(programs.get_draft(principal.user_id, args["draft_id"]))


def _validate_draft_tool(principal: mcp_tokens.Principal, args: dict) -> dict:
    draft = programs.validate_draft(principal.user_id, args["draft_id"], args["expected_revision"])
    validation = draft["validation"]
    return {
        **_draft_output(draft),
        "review": {key: _compact(validation[key]) for key in _REVIEW_SCHEMA["required"]},
    }


def _activate_draft_tool(principal: mcp_tokens.Principal, args: dict) -> dict:
    user_id, draft_id = principal.user_id, args["draft_id"]
    try:
        receipt = programs.activate_draft(
            user_id,
            draft_id,
            args["expected_revision"],
            args["validation_token"],
            args.get("acknowledge_insufficient_data", False),
            channel="mcp",
        )
    except programs.PlanningError as exc:
        if exc.status == 409 and str(exc) == "Conferma la sostituzione nell’app":
            raise ToolFailure(
                "confirm_in_app",
                "Questa attivazione sostituisce o rimuove sedute: va confermata nell'app.",
                [_preview_path(draft_id)],
            ) from None
        raise
    return {key: receipt[key] for key in ("draft_id", "plan_id", "sessions_count", "status")}


# ---- schemas -------------------------------------------------------------------------------


def _object(properties: dict, required: tuple[str, ...] = (), *, strict: bool = True) -> dict:
    schema: dict[str, Any] = {"type": "object", "properties": properties}
    if required:
        schema["required"] = list(required)
    if strict:
        schema["additionalProperties"] = False
    return schema


_STRING = {"type": "string"}
_NULLABLE_STRING = {"type": ["string", "null"]}
_INTEGER = {"type": "integer"}
_NEXT = {"type": ["integer", "null"]}
_OBJECTS = {"type": "array", "items": {"type": "object"}}
_UUID = {"type": "string", "pattern": _UUID_PATTERN}
_PAGE = {
    "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 50},
    "offset": {"type": "integer", "minimum": 0, "default": 0},
}
_DESTINATION = {
    "name": {"type": "string", "minLength": 1, "maxLength": 200},
    "mode": {"type": "string", "enum": ["new", "merge", "replace"], "default": "new"},
    "target_plan_id": {"type": "string", "minLength": 1, "maxLength": 200},
    "request_id": {**_UUID, "description": "UUID per ripetere la stessa richiesta senza duplicare la bozza"},
}

_PREVIEW_SCHEMA = _object(
    {
        "id": _STRING,
        "revision": _INTEGER,
        "name": _STRING,
        "kind": _STRING,
        "channel": _STRING,
        "status": _STRING,
        "mode": _STRING,
        "target_plan_id": _NULLABLE_STRING,
        "sessions_count": _INTEGER,
        "sessions": _OBJECTS,
        "error": {"type": ["object", "null"]},
    },
    ("id", "revision", "status", "sessions_count", "sessions"),
    strict=False,
)
_DRAFT_SCHEMA = _object({"draft": _PREVIEW_SCHEMA, "preview_path": _STRING}, ("draft", "preview_path"), strict=False)
_REVIEW_ISSUE = _object({"code": _STRING, "message": _STRING, "date": _STRING}, ("code", "message"))
_IMPACT_PROGRAM = _object(
    {"id": _STRING, "name": _STRING, "is_active": {"type": "boolean"}},
    ("id", "name", "is_active"),
)
_REVIEW_SCHEMA = _object(
    {
        "token": _STRING,
        "reviewed_on": _STRING,
        "context_revision": _INTEGER,
        "status": {"type": "string", "enum": ["compatible", "conflict", "insufficient_data"]},
        "conflicts": {"type": "array", "items": _REVIEW_ISSUE},
        "warnings": {"type": "array", "items": _REVIEW_ISSUE},
        "missing_data": {"type": "array", "items": _STRING},
        "notes": {"type": "array", "items": _STRING},
        "confirmations": {"type": "array", "items": _object(
            {"code": _STRING, "message": _STRING}, ("code", "message"))},
        "impact": _object(
            {
                "added": _OBJECTS,
                "removed": _OBJECTS,
                "preserved": _OBJECTS,
                "programs": {"type": "array", "items": _IMPACT_PROGRAM},
            },
            ("added", "removed", "preserved", "programs"),
        ),
    },
    ("token", "reviewed_on", "context_revision", "status", "conflicts", "warnings", "missing_data", "impact",
     "notes", "confirmations"),
    strict=False,
)


def _build_tools() -> dict[str, tuple[types.Tool, frozenset[str], Callable]]:
    read_only = types.ToolAnnotations(read_only_hint=True, open_world_hint=False)
    drafting = types.ToolAnnotations(read_only_hint=False, destructive_hint=False, open_world_hint=False)
    session_schema = TrainingSessionIn.model_json_schema()
    session_defs = session_schema.pop("$defs")
    for field in _SERVER_FIELDS:
        session_schema["properties"].pop(field, None)
    session_schema["additionalProperties"] = False
    table: list[tuple] = [
        (
            "get_yaml_format",
            (),
            _get_yaml_format_tool,
            "Primo passo per creare una bozza da YAML: restituisce il formato accettato da Passo "
            "e un esempio completo. Usa il risultato per comporre il documento per create_yaml_draft.",
            _object({}),
            _object({"format": _STRING, "example": _STRING}, ("format", "example")),
            read_only,
        ),
        (
            "list_programs",
            ("read",),
            _list_programs_tool,
            "Elenca i programmi di allenamento dell'utente.",
            _object(dict(_PAGE)),
            _object({"programs": _OBJECTS, "next_offset": _NEXT}, ("programs", "next_offset"), strict=False),
            read_only,
        ),
        (
            "list_program_sessions",
            ("read",),
            _list_sessions_tool,
            "Elenca le sedute di un programma, in ordine di data.",
            _object({"plan_id": {"type": "string", "minLength": 1, "maxLength": 200}, **_PAGE}, ("plan_id",)),
            _object({"sessions": _OBJECTS, "next_offset": _NEXT}, ("sessions", "next_offset"), strict=False),
            read_only,
        ),
        (
            "create_yaml_draft",
            ("write",),
            _create_yaml_tool,
            "Crea una bozza da un documento YAML. Prima consulta get_yaml_format. Se draft.status è "
            "failed, leggi draft.error per correggere il documento. Se la bozza è valida, chiama "
            "validate_draft con draft.id e draft.revision, poi mostra preview_path per la conferma in Passo.",
            _object({**_DESTINATION, "yaml": {"type": "string", "minLength": 1}}, ("name", "yaml")),
            _DRAFT_SCHEMA,
            drafting,
        ),
        (
            "create_sessions_draft",
            ("write",),
            _create_sessions_tool,
            "Crea una bozza da sedute già strutturate in JSON. Se hai un documento YAML, usa "
            "get_yaml_format e create_yaml_draft. Dopo la creazione chiama validate_draft con "
            "draft.id e draft.revision, poi mostra preview_path per la conferma in Passo.",
            {
                **_object(
                    {**_DESTINATION, "sessions": {
                        "type": "array", "items": session_schema, "minItems": 1, "maxItems": MAX_SESSIONS,
                    }},
                    ("name", "sessions"),
                ),
                "$defs": session_defs,
            },
            _DRAFT_SCHEMA,
            drafting,
        ),
        (
            "get_draft",
            ("read",),
            _get_draft_tool,
            "Legge una bozza: stato, revisione, sedute ed errori.",
            _object({"draft_id": _UUID}, ("draft_id",)),
            _DRAFT_SCHEMA,
            read_only,
        ),
        (
            "validate_draft",
            ("write",),
            _validate_draft_tool,
            "Controlla una bozza contro programmi e disponibilità. Restituisce conflitti, dati mancanti, "
            "la nuova revisione e il token della verifica. Mostra l'esito e preview_path all'utente "
            "per aprire la bozza e confermarla nell'app.",
            _object({"draft_id": _UUID, "expected_revision": {"type": "integer", "minimum": 1}},
                    ("draft_id", "expected_revision")),
            _object(
                {**_DRAFT_SCHEMA["properties"], "review": _REVIEW_SCHEMA},
                ("draft", "preview_path", "review"),
                strict=False,
            ),
            drafting,
        ),
        (
            "activate_draft",
            ("activate",),
            _activate_draft_tool,
            "Pubblica nel calendario una bozza già controllata. Chiama solo se l'utente lo ha chiesto. "
            "Usa la revisione della bozza e review.token ricevuti da validate_draft. Imposta "
            "acknowledge_insufficient_data solo se review.confirmations non è vuoto, dopo averlo mostrato e "
            "aver ottenuto il consenso; review.notes è solo informativo. "
            "Rifiutata se sostituisce o rimuove sedute: in quel caso si conferma nell'app.",
            _object(
                {
                    "draft_id": _UUID,
                    "expected_revision": {"type": "integer", "minimum": 1},
                    "validation_token": {"type": "string", "minLength": 1, "maxLength": 200},
                    "acknowledge_insufficient_data": {"type": "boolean", "default": False},
                },
                ("draft_id", "expected_revision", "validation_token"),
            ),
            _object(
                {"draft_id": _STRING, "plan_id": _STRING, "sessions_count": _INTEGER, "status": _STRING},
                ("draft_id", "plan_id", "sessions_count", "status"),
                strict=False,
            ),
            types.ToolAnnotations(
                read_only_hint=False, destructive_hint=False, idempotent_hint=True, open_world_hint=True
            ),
        ),
    ]
    return {
        name: (
            types.Tool(
                name=name,
                description=description,
                input_schema=input_schema,
                output_schema=output_schema,
                annotations=annotations,
            ),
            frozenset(scopes),
            handler,
        )
        for name, scopes, handler, description, input_schema, output_schema, annotations in table
    }


TOOLS = _build_tools()


def _check_text(value: Any) -> None:
    """What JSON allows but PostgreSQL or the domain cannot store."""
    if isinstance(value, str):
        if "\x00" in value or any("\ud800" <= char <= "\udfff" for char in value):
            raise ToolFailure("invalid_input", "Il testo contiene caratteri non ammessi")
    elif isinstance(value, float) and not math.isfinite(value):
        raise ToolFailure("invalid_input", "I numeri devono essere finiti")
    elif isinstance(value, dict):
        for key, item in value.items():
            _check_text(key)
            _check_text(item)
    elif isinstance(value, list):
        for item in value:
            _check_text(item)


def _check_arguments(schema: dict, args: dict) -> None:
    _check_text(args)
    error = jsonschema.exceptions.best_match(jsonschema.Draft202012Validator(schema).iter_errors(args))
    if error is None:
        return
    path = "/".join(str(part) for part in error.absolute_path) or "argomenti"
    raise ToolFailure("invalid_input", "Argomenti non validi", [f"{path}: {error.message[:200]}"])


def _run_tool(principal: mcp_tokens.Principal, name: str, args: dict) -> dict:
    entry = TOOLS.get(name)
    if entry is None:
        raise ToolFailure("invalid_input", "Strumento sconosciuto")
    tool, scopes, handler = entry
    missing = sorted(scopes - principal.scopes)
    if missing:
        raise ToolFailure("insufficient_scope", "Il token non ha il permesso richiesto", missing)
    mcp_tokens.mark_used(principal)
    try:
        _check_arguments(tool.input_schema, args)
        # JSON Schema patterns are searched, and `$` also matches before a final newline.
        for key in ("draft_id", "request_id"):
            if key in args and not re.fullmatch(_UUID_PATTERN, args[key]):
                raise ToolFailure("invalid_input", "Argomenti non validi", [f"{key}: UUID non valido"])
        return handler(principal, args)
    except programs.PlanningError as exc:
        raise _domain_failure(exc) from None
    except RecursionError:
        raise ToolFailure("too_large", "Struttura troppo profonda") from None


async def _list_tools(ctx, params) -> types.ListToolsResult:
    return types.ListToolsResult(tools=[tool for tool, _, _ in TOOLS.values()])


async def _call_tool(ctx, params: types.CallToolRequestParams) -> types.CallToolResult:
    principal = ctx.request.scope["passo.mcp"]
    try:
        output = await anyio.to_thread.run_sync(_run_tool, principal, params.name, params.arguments or {})
    except ToolFailure as exc:
        return _error_result(exc.code, exc.message, exc.details)
    except Exception:  # noqa: BLE001 - details go to the server log, not to the client
        logger.exception("MCP tool failed")
        return _error_result("internal", "Errore interno. Riprova.", [])
    text = json.dumps(output, ensure_ascii=False)
    return types.CallToolResult(content=[types.TextContent(type="text", text=text)], structured_content=output)


def _error_result(code: str, message: str, details: list[str]) -> types.CallToolResult:
    text = json.dumps({"code": code, "message": message, "details": details}, ensure_ascii=False)
    return types.CallToolResult(content=[types.TextContent(type="text", text=text)], is_error=True)


server: Server = Server(
    "passo",
    version="1",
    instructions=(
        "Per importare YAML in Passo, chiama get_yaml_format, poi create_yaml_draft e validate_draft. "
        "Per sedute in JSON usa create_sessions_draft e validate_draft. Mostra l'esito della validazione "
        "e preview_path per la conferma nell'app. activate_draft è riservato alle richieste esplicite "
        "di pubblicazione che il token e l'impatto consentono."
    ),
    on_list_tools=_list_tools,
    on_call_tool=_call_tool,
)


# ---- HTTP ----------------------------------------------------------------------------------


class _RateLimiter:
    """A one-minute sliding window per token, in this process. Event-loop use only."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = {}

    def retry_after(self, key: str) -> int:
        limit = int(os.getenv("PASSO_MCP_RATE_PER_MINUTE") or DEFAULT_RATE_PER_MINUTE)
        now = time.monotonic()
        hits = self._hits.setdefault(key, deque())
        while hits and now - hits[0] >= 60:
            hits.popleft()
        if len(hits) >= limit:
            return max(1, int(60 - (now - hits[0])) + 1) if hits else 60
        hits.append(now)
        return 0


def _refuse(status: int, message: str, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status, headers={"Cache-Control": "no-store", **(headers or {})})


class McpEndpoint:
    """The ASGI app behind `/mcp`: Host/Origin, bearer token and rate limit, then the SDK."""

    def __init__(self) -> None:
        self._manager: StreamableHTTPSessionManager | None = None
        self._rate = _RateLimiter()

    @contextlib.asynccontextmanager
    async def lifespan(self):
        # A session manager runs once, so each application start gets its own.
        manager = StreamableHTTPSessionManager(
            app=server,
            json_response=True,
            stateless=True,
            # Host and Origin are checked once, in `_admit`, before authentication.
            security_settings=TransportSecuritySettings(enable_dns_rebinding_protection=False),
            max_request_body_size=MAX_REQUEST_BYTES,
        )
        async with manager.run():
            self._manager = manager
            try:
                yield
            finally:
                self._manager = None

    async def __call__(self, scope, receive, send) -> None:
        response = await self._admit(scope)
        if response is not None:
            await response(scope, receive, send)
            return
        await self._manager.handle_request(scope, receive, send)

    async def _admit(self, scope):
        """None when the request may proceed (with `scope["passo.mcp"]` set)."""
        request = Request(scope)
        denied = await TransportSecurityMiddleware(security_settings()).validate_request(request)
        if denied is not None:
            return denied
        headers = request.headers.getlist("authorization")
        scheme, _, token = headers[0].partition(" ") if len(headers) == 1 else ("", "", "")
        if scheme.lower() != "bearer" or not token.strip():
            return _refuse(401, "Serve un token MCP", {"WWW-Authenticate": "Bearer"})
        try:
            principal = await anyio.to_thread.run_sync(mcp_tokens.authenticate, token.strip())
        except Exception:  # noqa: BLE001
            logger.exception("MCP authentication failed")
            return _refuse(503, "Servizio non disponibile")
        if principal is None:
            return _refuse(401, "Token non valido, scaduto o revocato",
                           {"WWW-Authenticate": 'Bearer error="invalid_token"'})
        wait = self._rate.retry_after(principal.token_id)
        if wait:
            return _refuse(429, "Troppe richieste", {"Retry-After": str(wait)})
        if request.method != "POST":
            return _refuse(405, "Metodo non consentito", {"Allow": "POST"})
        if self._manager is None:
            return _refuse(503, "Servizio non disponibile")
        scope["passo.mcp"] = principal
        return None


endpoint = McpEndpoint()
