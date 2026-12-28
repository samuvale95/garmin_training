"""Personal tokens and the MCP server, end to end: a real uvicorn server with the app's
lifespan, the official SDK client, and a throwaway schema in a local PostgreSQL.

Requires PASSO_TEST_DATABASE_URL pointing at localhost; DATABASE_URL is never used.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import socket
import threading
import time
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

import anyio
import httpx
import httpx2
import psycopg
import pytest
import yaml
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from psycopg.conninfo import conninfo_to_dict

from training_plan import db, mcp_tokens, parser, plan_store, programs
from training_plan.api import mcp_server


@pytest.fixture
def store(monkeypatch):
    url = os.getenv("PASSO_TEST_DATABASE_URL")
    if not url:
        pytest.skip("PASSO_TEST_DATABASE_URL non configurato: richiede PostgreSQL locale isolato")
    if conninfo_to_dict(url).get("host") not in ("localhost", "127.0.0.1", "::1", "/tmp", "/private/tmp"):
        pytest.fail("I test di integrazione rifiutano database remoti")
    schema = "passo_mcp_test_" + uuid4().hex
    with psycopg.connect(url) as conn:
        conn.execute(f'CREATE SCHEMA "{schema}"')

    def connect():
        return psycopg.connect(url, options=f"-c search_path={schema} -c statement_timeout=8000 -c lock_timeout=5000")

    monkeypatch.setattr(db, "connect", connect)
    yield connect
    with psycopg.connect(url) as conn:
        conn.execute(f'DROP SCHEMA "{schema}" CASCADE')


@contextmanager
def _serving(app):
    import uvicorn

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning", lifespan="on"))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 20
        while not server.started:
            assert thread.is_alive() and time.monotonic() < deadline, "server non avviato"
            time.sleep(0.02)
        yield f"http://127.0.0.1:{sock.getsockname()[1]}"
    finally:
        server.should_exit = True
        thread.join(10)
        sock.close()


@pytest.fixture
def api(store, monkeypatch):
    monkeypatch.delenv("DEV_AUTH_BYPASS_USER_ID", raising=False)
    monkeypatch.delenv("RENDER_EXTERNAL_URL", raising=False)
    monkeypatch.delenv("PASSO_MCP_ALLOWED_HOSTS", raising=False)
    monkeypatch.delenv("PASSO_MCP_RATE_PER_MINUTE", raising=False)
    monkeypatch.setenv("PASSO_DEV_TEST_USERS", "1")
    monkeypatch.setenv("PASSO_WEB_ORIGIN", "http://localhost:3000")
    from training_plan.api.app import app
    from training_plan.api.jobs import job_store

    pushed: list[str] = []

    def queue(user_id, *, automatic=False):
        assert automatic
        assert plan_store.list_sessions(user_id)
        pushed.append(user_id)

    monkeypatch.setattr(job_store, "start", queue)
    with _serving(app) as base:
        monkeypatch.setenv("PASSO_API_PUBLIC_URL", base)
        with httpx.Client(base_url=base, timeout=30, trust_env=False) as client:
            client.pushed = pushed
            yield client


class User:
    def __init__(self, client: httpx.Client):
        raw = str(uuid4())
        self.client = client
        self.id = f"dev-test-{raw}"
        self.headers = {"Authorization": f"Bearer dev-test:{raw}"}

    def issue(self, *scopes, **extra) -> dict:
        body = {"label": "test", **({"scopes": list(scopes)} if scopes else {}), **extra}
        response = self.client.post("/settings/mcp-tokens", json=body, headers=self.headers)
        assert response.status_code == 201, response.text
        return response.json()


def bearer(token: dict) -> dict:
    return {"Authorization": f"Bearer {token['token']}"}


def rpc(client, token, method="tools/list", params=None, headers=None):
    return client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
        headers={"Accept": "application/json, text/event-stream", **bearer(token), **(headers or {})},
    )


def mcp(client: httpx.Client, token: dict, work, mode="legacy"):
    """Run `work(sdk_client)` over Streamable HTTP with the token."""

    async def main():
        async with httpx2.AsyncClient(headers=bearer(token), timeout=30, trust_env=False) as http:
            transport = streamable_http_client(f"{str(client.base_url).rstrip('/')}/mcp", http_client=http)
            async with Client(transport, mode=mode) as sdk:
                return await work(sdk)

    return anyio.run(main)


def call(client, token, name, arguments=None):
    """`(is_error, payload)` of one tool call."""

    async def work(sdk):
        result = await sdk.call_tool(name, arguments or {})
        return bool(result.is_error), json.loads(result.content[0].text)

    return mcp(client, token, work)


def ok(client, token, name, arguments=None) -> dict:
    failed, payload = call(client, token, name, arguments)
    assert not failed, payload
    return payload


def err(client, token, name, arguments=None) -> dict:
    failed, payload = call(client, token, name, arguments)
    assert failed, payload
    assert set(payload) == {"code", "message", "details"}
    return payload


def session(day=7, title="Corsa facile", minutes=30, **extra):
    return {
        "date": (date.today() + timedelta(days=day)).isoformat(),
        "sport": "running",
        "title": title,
        "steps": [{"type": "interval", "duration_type": "time", "duration_value": minutes}],
        **extra,
    }


def yaml_draft(name, sessions, **destination):
    return {"name": name, "yaml": yaml.safe_dump({"sessions": sessions}), **destination}


def publish(client, token, sessions, **destination) -> dict:
    draft = ok(client, token, "create_yaml_draft", yaml_draft("Piano", sessions, **destination))["draft"]
    checked = ok(client, token, "validate_draft", {"draft_id": draft["id"], "expected_revision": draft["revision"]})
    return ok(client, token, "activate_draft", {
        "draft_id": draft["id"],
        "expected_revision": checked["draft"]["revision"],
        "validation_token": checked["review"]["token"],
        "acknowledge_insufficient_data": True,
    })


# ---- token management ----------------------------------------------------------------------


def test_token_is_shown_once_stored_hashed_and_defaults_to_ninety_days(api, store):
    user = User(api)
    response = api.post("/settings/mcp-tokens", json={"label": "  Claude  "}, headers=user.headers)

    assert response.status_code == 201
    assert response.headers["cache-control"] == "no-store"
    created = response.json()
    assert set(created) == {"id", "label", "scopes", "created_at", "expires_at", "last_used_at", "revoked_at",
                            "token", "mcp_url"}
    assert created["token"].startswith("passo_mcp_") and len(created["token"]) >= 53
    assert created["label"] == "Claude" and created["scopes"] == ["read", "write"]
    assert created["mcp_url"] == f"{str(api.base_url).rstrip('/')}/mcp"
    lifetime = datetime.fromisoformat(created["expires_at"]) - datetime.now(timezone.utc)
    assert timedelta(days=89, hours=23) < lifetime <= timedelta(days=90)

    listed = api.get("/settings/mcp-tokens", headers=user.headers).json()["tokens"]
    assert [t["id"] for t in listed] == [created["id"]]
    assert "token" not in listed[0] and "token_hash" not in listed[0]
    with store() as conn:
        row = conn.execute("SELECT * FROM mcp_token").fetchone()
        stored = conn.execute("SELECT token_hash FROM mcp_token").fetchone()[0]
    assert bytes(stored) == hashlib.sha256(created["token"].encode()).digest()
    assert created["token"] not in str(row)


@pytest.mark.parametrize("body", [
    {"label": " "},
    {"label": "x" * 81},
    {"label": "a", "scopes": []},
    {"label": "a", "scopes": ["admin"]},
    {"label": "a", "scopes": ["read", "read"]},
    {"label": "a", "expires_at": "2020-01-01T00:00:00Z"},
    {"label": "a", "expires_at": "2099-01-01T00:00:00"},
    {"label": "a", "user_id": "someone-else"},
])
def test_invalid_token_requests_are_refused(api, body):
    assert api.post("/settings/mcp-tokens", json=body, headers=User(api).headers).status_code == 422


def test_at_most_ten_active_tokens_and_revocation_frees_a_slot(api):
    user = User(api)
    tokens = [user.issue() for _ in range(10)]
    full = api.post("/settings/mcp-tokens", json={"label": "undicesimo"}, headers=user.headers)
    assert full.status_code == 409
    for _ in range(2):  # revoking is idempotent
        revoked = api.delete(f"/settings/mcp-tokens/{tokens[0]['id']}", headers=user.headers)
        assert revoked.json() == {"revoked": True, "id": tokens[0]["id"]}
    user.issue()
    User(api).issue()  # the limit is per user


def test_another_users_token_cannot_be_listed_or_revoked(api):
    owner, other = User(api), User(api)
    token = owner.issue()

    assert api.get("/settings/mcp-tokens", headers=other.headers).json() == {"tokens": []}
    for token_id in (token["id"], str(uuid4()), "non-un-uuid"):
        assert api.delete(f"/settings/mcp-tokens/{token_id}", headers=other.headers).status_code == 404
    assert rpc(api, token).status_code == 200


def test_mcp_token_is_useless_on_the_rest_api(api, monkeypatch):
    token = User(api).issue("read", "write", "activate")

    def refused():
        assert api.get("/settings/mcp-tokens", headers=bearer(token)).status_code == 401
        assert api.post("/settings/mcp-tokens", json={"label": "figlio"}, headers=bearer(token)).status_code == 401
        assert api.get("/plan/drafts", headers=bearer(token)).status_code == 401
        assert api.get("/plan/list", headers=bearer(token)).status_code == 401

    refused()
    # Not even the local development bypass turns it into a session.
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "dev-bypass")
    refused()
    # And the bypass does not open /mcp.
    assert api.post("/mcp", json={}).status_code == 401
    assert api.post("/mcp", json={}, headers={"Authorization": "Bearer dev-athlete"}).status_code == 401


# ---- authentication at /mcp ----------------------------------------------------------------


def test_revoked_and_expired_tokens_fail_on_the_next_request(api, store):
    user = User(api)
    revoked, expired = user.issue(), user.issue()

    reached = []

    async def work(sdk):
        await sdk.list_tools()
        with store() as conn:
            conn.execute("UPDATE mcp_token SET revoked_at = now() WHERE id = %s", [revoked["id"]])
        reached.append("revoked")
        await sdk.call_tool("list_programs", {})

    with pytest.raises(BaseException):  # the SDK fails the call made on the open connection
        mcp(api, revoked, work)
    assert reached == ["revoked"]
    assert rpc(api, revoked).status_code == 401

    assert rpc(api, expired).status_code == 200
    with store() as conn:
        conn.execute("UPDATE mcp_token SET expires_at = now() - interval '1 second' WHERE id = %s", [expired["id"]])
    response = rpc(api, expired)
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Bearer")


def test_missing_and_unknown_credentials_get_401(api):
    for headers in ({}, {"Authorization": "Basic x"}, {"Authorization": "Bearer passo_mcp_" + "a" * 43}):
        response = api.post("/mcp", json={}, headers=headers)
        assert response.status_code == 401
        assert response.headers["www-authenticate"].startswith("Bearer")


def test_exact_path_methods_origin_host_and_size(api, monkeypatch):
    token = User(api).issue()

    assert rpc(api, token).status_code == 200  # no redirect to /mcp/
    for method in ("GET", "DELETE"):
        response = api.request(method, "/mcp", headers=bearer(token))
        assert response.status_code == 405 and response.headers["allow"] == "POST"
    assert rpc(api, token, headers={"Origin": "https://evil.example"}).status_code == 403
    assert rpc(api, token, headers={"Origin": "null"}).status_code == 403
    assert rpc(api, token, headers={"Origin": "http://localhost:3000"}).status_code == 200
    assert rpc(api, token, headers={"Host": "evil.example"}).status_code == 421
    # A forwarded header is whatever the caller says: it opens nothing.
    assert rpc(api, token, headers={"Host": "evil.example", "X-Forwarded-Host": "127.0.0.1"}).status_code == 421
    notification = api.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"},
                            headers={"Accept": "application/json, text/event-stream", **bearer(token)})
    assert notification.status_code == 202
    huge = api.post("/mcp", content=b"x" * (mcp_server.MAX_REQUEST_BYTES + 1),
                    headers={"Content-Type": "application/json", **bearer(token)})
    assert huge.status_code == 413


def test_behind_a_proxy_only_the_configured_public_host_is_accepted(api, monkeypatch):
    token = User(api).issue()
    monkeypatch.setenv("PASSO_API_PUBLIC_URL", "https://passo.example:8443")

    accepted = rpc(api, token, headers={"Host": "passo.example:8443", "Origin": "https://passo.example:8443"})
    assert accepted.status_code == 200
    assert rpc(api, token, headers={"Host": "other.example:8443"}).status_code == 421
    assert rpc(api, token, headers={"Origin": "http://localhost:9999"}).status_code == 403
    assert mcp_server.mcp_url() == "https://passo.example:8443/mcp"

    monkeypatch.setenv("PASSO_API_PUBLIC_URL", "https://passo.example")
    assert rpc(api, token, headers={"Host": "passo.example:443"}).status_code == 200


def test_requests_are_rate_limited_per_token(api, monkeypatch):
    user = User(api)
    first, second = user.issue(), user.issue()
    monkeypatch.setenv("PASSO_MCP_RATE_PER_MINUTE", "3")

    assert [rpc(api, first).status_code for _ in range(4)] == [200, 200, 200, 429]
    assert int(rpc(api, first).headers["retry-after"]) >= 1
    assert rpc(api, second).status_code == 200


# ---- the SDK client ------------------------------------------------------------------------


def test_yaml_format_example_is_accepted_by_the_real_parser():
    format_info = mcp_server._get_yaml_format_tool(None, {})
    assert set(format_info) == {"format", "example"}
    assert "sessions" in format_info["format"]
    parsed = parser.parse_plan_text(format_info["example"])
    assert [s.sport for s in parsed.sessions] == ["running", "calisthenics"]


@pytest.mark.parametrize("mode", ["legacy", "auto"])
def test_sdk_client_initialises_lists_tools_and_creates_a_draft(api, mode):
    user = User(api)
    token = user.issue()

    async def work(sdk):
        tools = (await sdk.list_tools()).tools
        assert "get_yaml_format" in next(t for t in tools if t.name == "create_yaml_draft").description
        format_info = await sdk.call_tool("get_yaml_format", {})
        assert not format_info.is_error
        created = await sdk.call_tool("create_yaml_draft", {
            "name": "Da MCP", "yaml": format_info.structured_content["example"],
        })
        return sdk.protocol_version, sdk.server_info.name, tools, created

    protocol, server_name, tools, created = mcp(api, token, work, mode)

    assert server_name == "passo" and protocol
    assert [t.name for t in tools] == [
        "get_yaml_format", "list_programs", "list_program_sessions", "create_yaml_draft",
        "create_sessions_draft", "get_draft", "validate_draft", "activate_draft",
    ]
    assert all(t.input_schema["additionalProperties"] is False for t in tools)
    assert not created.is_error, created.content
    draft = created.structured_content["draft"]
    assert (draft["status"], draft["channel"], draft["mode"], draft["sessions_count"]) == ("draft", "mcp", "new", 2)
    assert created.structured_content["preview_path"] == f"/week/programs/drafts/{draft['id']}"
    assert programs.get_draft(user.id, draft["id"])["channel"] == "mcp"
    assert plan_store.list_sessions(user.id) == []  # a draft publishes nothing
    last_used = api.get("/settings/mcp-tokens", headers=user.headers).json()["tokens"][0]["last_used_at"]
    assert last_used


def test_full_flow_validates_activates_once_and_lists_the_program(api):
    user = User(api)
    token = user.issue("read", "write", "activate")
    draft = ok(api, token, "create_yaml_draft", yaml_draft("Base", [session(7), session(9, "Lungo", 40)]))["draft"]
    checked = ok(api, token, "validate_draft", {"draft_id": draft["id"], "expected_revision": draft["revision"]})
    assert set(checked["review"]) == {
        "token", "reviewed_on", "context_revision", "status", "conflicts", "warnings", "missing_data", "impact",
        "notes", "confirmations",
    }
    assert checked["review"]["confirmations"] == [] and checked["review"]["notes"]
    impact = checked["review"]["impact"]
    assert [item["title"] for item in impact["added"]] == ["Corsa facile", "Lungo"]
    assert impact["removed"] == impact["preserved"] == impact["programs"] == []
    arguments = {"draft_id": draft["id"], "expected_revision": checked["draft"]["revision"],
                 "validation_token": checked["review"]["token"]}

    stale = err(api, token, "activate_draft", {**arguments, "expected_revision": draft["revision"]})
    assert stale["code"] == "conflict"
    assert api.pushed == []

    # Nothing but informational notes: no consent to give.
    receipt = ok(api, token, "activate_draft", arguments)
    assert receipt["status"] == "active" and receipt["sessions_count"] == 2
    assert ok(api, token, "activate_draft", arguments) == receipt  # a retry, not a second copy
    assert api.pushed == [user.id]

    listed = ok(api, token, "list_programs")
    assert listed == {"programs": [{"id": receipt["plan_id"], "name": "Base", "is_active": True,
                                    "sports": ["running"], "sessions_count": 2}], "next_offset": None}
    first = ok(api, token, "list_program_sessions", {"plan_id": receipt["plan_id"], "limit": 1})
    assert first["next_offset"] == 1 and first["sessions"][0]["title"] == "Corsa facile"
    rest = ok(api, token, "list_program_sessions", {"plan_id": receipt["plan_id"], "offset": 1})
    assert rest["next_offset"] is None and [s["title"] for s in rest["sessions"]] == ["Lungo"]


def test_a_real_warning_still_needs_consent_through_mcp(api):
    user = User(api)
    token = user.issue("read", "write", "activate")
    programs.save_constraints(user.id, {"expected_revision": 0, "available_days": list(range(7)),
                                        "max_daily_minutes": 90, "max_sessions_per_day": 1})
    unverifiable = {**session(7), "steps": [{"type": "interval", "duration_type": "distance", "duration_value": 5}]}
    draft = ok(api, token, "create_yaml_draft", yaml_draft("Distanze", [unverifiable]))["draft"]
    checked = ok(api, token, "validate_draft", {"draft_id": draft["id"], "expected_revision": draft["revision"]})
    assert [item["code"] for item in checked["review"]["confirmations"]] == ["unverifiable"]
    arguments = {"draft_id": draft["id"], "expected_revision": checked["draft"]["revision"],
                 "validation_token": checked["review"]["token"]}

    without_consent = err(api, token, "activate_draft", arguments)
    assert without_consent["code"] == "invalid_input" and without_consent["details"]
    assert plan_store.list_sessions(user.id) == []
    assert ok(api, token, "activate_draft", {**arguments, "acknowledge_insufficient_data": True})["status"] == "active"


def test_activation_that_would_replace_sessions_is_left_to_the_app(api):
    user = User(api)
    token = user.issue("read", "write", "activate")
    plan_id = publish(api, token, [session(7)])["plan_id"]
    before = plan_store.list_sessions(user.id)
    api.pushed.clear()

    draft = ok(
        api, token, "create_yaml_draft",
        yaml_draft("Sostituzione", [session(7, "Nuova")], mode="replace", target_plan_id=plan_id),
    )["draft"]
    checked = ok(api, token, "validate_draft", {"draft_id": draft["id"], "expected_revision": draft["revision"]})
    assert len(checked["review"]["impact"]["removed"]) == 1
    refused = err(api, token, "activate_draft", {
        "draft_id": draft["id"], "expected_revision": checked["draft"]["revision"],
        "validation_token": checked["review"]["token"], "acknowledge_insufficient_data": True,
    })

    assert refused["code"] == "confirm_in_app"
    assert refused["details"] == [f"/week/programs/drafts/{draft['id']}"]
    assert plan_store.list_sessions(user.id) == before and api.pushed == []


def test_scopes_are_independent(api):
    user = User(api)
    read, write, both = user.issue("read"), user.issue("write"), user.issue("read", "write")
    for token in (read, write, user.issue("activate")):
        assert set(ok(api, token, "get_yaml_format")) == {"format", "example"}
    args = {"name": "Solo scrittura", "sessions": [session()], "request_id": str(uuid4())}
    created = ok(api, write, "create_sessions_draft", args)["draft"]
    assert created["channel"] == "mcp" and created["sessions"][0]["title"] == "Corsa facile"
    assert ok(api, write, "create_sessions_draft", args)["draft"]["id"] == created["id"]
    assert err(api, write, "create_sessions_draft", {**args, "sessions": []})["code"] == "invalid_input"
    assert plan_store.list_sessions(user.id) == []
    target = {"draft_id": created["id"], "expected_revision": created["revision"]}

    for token, name, arguments in (
        (read, "create_yaml_draft", {"name": "No", "yaml": "sessions: []"}),
        (read, "create_sessions_draft", args),
        (read, "validate_draft", target),
        (write, "get_draft", {"draft_id": created["id"]}),
        (write, "list_programs", {}),
        (both, "activate_draft", {**target, "validation_token": "x"}),
    ):
        refused = err(api, token, name, arguments)
        assert refused["code"] == "insufficient_scope", (name, refused)
    assert len(programs.list_drafts(user.id)) == 1
    assert ok(api, read, "get_draft", {"draft_id": created["id"]})["draft"]["revision"] == created["revision"]
    assert ok(api, write, "validate_draft", target)["draft"]["revision"] > created["revision"]


def test_one_user_cannot_reach_anothers_drafts_or_programs(api):
    owner, other = User(api), User(api)
    mine = owner.issue("read", "write", "activate")
    theirs = other.issue("read", "write", "activate")
    plan_id = publish(api, mine, [session(7)])["plan_id"]
    draft = ok(api, mine, "create_yaml_draft", yaml_draft("Privata", [session(9)]))["draft"]
    target = {"draft_id": draft["id"], "expected_revision": draft["revision"]}

    assert ok(api, theirs, "list_programs")["programs"] == []
    for name, arguments in (
        ("list_program_sessions", {"plan_id": plan_id}),
        ("get_draft", {"draft_id": draft["id"]}),
        ("validate_draft", target),
        ("activate_draft", {**target, "validation_token": "x"}),
        ("create_yaml_draft", yaml_draft("Intruso", [session()], mode="merge", target_plan_id=plan_id)),
    ):
        assert err(api, theirs, name, arguments)["code"] == "not_found", name
    # The identity is the token's: there is no argument to claim another one.
    assert err(api, theirs, "list_programs", {"user_id": owner.id})["code"] == "invalid_input"
    assert programs.list_drafts(other.id) == []
    assert programs.get_draft(owner.id, draft["id"])["revision"] == draft["revision"]


def test_request_id_makes_creation_repeatable(api):
    user = User(api)
    token = user.issue()
    arguments = yaml_draft("Una sola", [session()], request_id=str(uuid4()))

    first = ok(api, token, "create_yaml_draft", arguments)["draft"]
    assert ok(api, token, "create_yaml_draft", arguments)["draft"]["id"] == first["id"]
    changed = err(api, token, "create_yaml_draft", {**arguments, "name": "Diversa"})
    assert changed["code"] == "conflict"
    assert len(programs.list_drafts(user.id)) == 1


def test_bad_input_is_explained_without_publishing_or_persisting(api):
    user = User(api)
    token = user.issue()
    valid = yaml_draft("x", [session()])
    for arguments in (
        {"name": "x"},
        {**valid, "yaml": ""},
        {**valid, "yaml": "sessions: \x00"},
        {**valid, "user_id": "altro"},
        {**valid, "plan_id": "altro"},
        {**valid, "extra": 1},
        {**valid, "request_id": "no"},
        {**valid, "mode": "merge"},
    ):
        assert err(api, token, "create_yaml_draft", arguments)["code"] == "invalid_input", arguments
    large = err(api, token, "create_yaml_draft", {"name": "x", "yaml": "#" * 2_000_001})
    assert large["code"] == "too_large"
    assert err(api, token, "nope")["code"] == "invalid_input"
    assert programs.list_drafts(user.id) == []


def test_invalid_yaml_is_kept_as_a_failed_draft_and_alias_bombs_are_not_expanded(api):
    user = User(api)
    token = user.issue()
    broken = ok(api, token, "create_yaml_draft", {"name": "Rotto", "yaml": "sessions:\n  - sport: running\n"})["draft"]
    assert broken["status"] == "failed" and broken["error"]["details"] and broken["sessions"] == []

    levels = ["a0: &a0 [x, x, x, x, x, x, x, x, x, x]"]
    levels += [f"a{i}: &a{i} [{', '.join([f'*a{i - 1}'] * 10)}]" for i in range(1, 9)]
    started = time.monotonic()
    bomb = err(api, token, "create_yaml_draft", {"name": "Bomba", "yaml": "\n".join(levels + ["sessions: *a8"])})
    assert bomb["code"] == "too_large" and "riga" in bomb["details"][0]
    assert time.monotonic() - started < 10
    assert [draft["name"] for draft in programs.list_drafts(user.id)] == ["Rotto"]


def test_unexpected_errors_reveal_nothing(api, monkeypatch):
    user = User(api)
    token = user.issue()

    def explode(*args, **kwargs):
        raise RuntimeError("postgresql://segreto@host/db")

    monkeypatch.setattr(programs, "create_draft", explode)
    failure = err(api, token, "create_yaml_draft", yaml_draft("x", [session()]))
    assert failure == {"code": "internal", "message": "Errore interno. Riprova.", "details": []}

    monkeypatch.setattr(mcp_tokens, "list_tokens", explode)
    response = api.get("/settings/mcp-tokens", headers=user.headers)
    assert response.status_code == 503 and "segreto" not in response.text
    monkeypatch.setattr(mcp_tokens, "authenticate", explode)
    response = rpc(api, token)
    assert response.status_code == 503 and "segreto" not in response.text


def test_token_never_reaches_the_logs(api, caplog):
    caplog.set_level(logging.DEBUG)
    user = User(api)
    token = user.issue()
    ok(api, token, "list_programs")
    err(api, token, "get_draft", {"draft_id": str(uuid4())})
    rpc(api, token, headers={"Origin": "https://evil.example"})
    rpc(api, token, headers={"Host": "evil.example"})
    api.get("/plan/drafts", headers=bearer(token))
    api.delete(f"/settings/mcp-tokens/{token['id']}", headers=user.headers)
    rpc(api, token)

    server_side = [r for r in caplog.records if not r.name.startswith(("httpx2", "httpcore", "mcp.client", "hpack"))]
    assert server_side
    assert all(token["token"] not in r.getMessage() for r in server_side)


# ---- schema --------------------------------------------------------------------------------


def test_schema_is_idempotent_and_closed_to_the_supabase_api_roles(api, store):
    legacy_id = uuid4()
    with store() as conn:
        conn.execute("ALTER TABLE mcp_token ALTER COLUMN expires_at DROP NOT NULL")
        conn.execute(
            """INSERT INTO mcp_token (user_id, id, label, scopes, token_hash, expires_at)
               VALUES (%s, %s, %s, %s, %s, NULL)""",
            ("legacy", legacy_id, "legacy", ["read"], b"legacy-test-row"),
        )
    mcp_tokens.ensure_schema()
    mcp_tokens.ensure_schema()
    with store() as conn:
        assert conn.execute("SELECT relrowsecurity FROM pg_class WHERE oid = 'mcp_token'::regclass").fetchone()[0]
        assert conn.execute(
            "SELECT expires_at = created_at + interval '90 days' FROM mcp_token WHERE id = %s",
            (legacy_id,),
        ).fetchone()[0]
        assert conn.execute(
            "SELECT attnotnull FROM pg_attribute WHERE attrelid = 'mcp_token'::regclass AND attname = 'expires_at'"
        ).fetchone()[0]
    # Roles are cluster-wide: create them inside a transaction that is rolled back.
    conn = store()
    try:
        if not conn.execute("SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user").fetchone()[0]:
            pytest.skip("serve CREATEROLE per simulare i ruoli Supabase")
        for role in ("anon", "authenticated"):
            if not conn.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", [role]).fetchone():
                conn.execute(f"CREATE ROLE {role}")
            conn.execute(f"GRANT ALL ON mcp_token TO {role}")
        conn.execute(mcp_tokens.SCHEMA)
        db.restrict_client_roles(conn, "mcp_token")
        for role in ("anon", "authenticated"):
            for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
                allowed = conn.execute("SELECT has_table_privilege(%s, 'mcp_token', %s)", [role, privilege]).fetchone()[0]
                assert not allowed, (role, privilege)
    finally:
        conn.rollback()
        conn.close()


def test_account_deletion_takes_the_tokens_with_it(api, store):
    from training_plan import account

    user = User(api)
    token = user.issue()
    assert account.delete_rows(user.id, email=None, was_admin=False)["mcp_token"] == 1
    with store() as conn:
        assert conn.execute("SELECT count(*) FROM mcp_token WHERE user_id = %s", [user.id]).fetchone()[0] == 0
    assert rpc(api, token).status_code == 401
