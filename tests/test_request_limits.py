"""Limits on YAML and JSON documents, and what a failure may say to the client."""

from contextlib import nullcontext
from types import SimpleNamespace

import jwt
import psycopg
import pytest
from fastapi.testclient import TestClient

from training_plan import db, parser, programs
from training_plan.api import body_limits
from training_plan.api import auth
from training_plan.api.app import app


def test_expanded_draft_is_rejected_before_persistence(monkeypatch):
    monkeypatch.setattr(parser, "MAX_YAML_NODES", 80)
    text = "samples: &samples [" + ", ".join(["x"] * 20) + "]\n" + "sessions: [*samples, *samples, *samples, *samples, *samples]"
    monkeypatch.setattr(db, "connect", lambda: pytest.fail("opened DB for oversized import"))
    with pytest.raises(programs.PlanningError) as error:
        programs.create_draft("u", {"name": "Corse", "source": "import", "original_yaml": text})
    assert error.value.status == 413


def test_huge_sessions_body_is_rejected_before_persistence(monkeypatch):
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    monkeypatch.setattr(db, "connect", lambda: pytest.fail("opened DB for oversized import"))
    response = TestClient(app).post("/plan/drafts", json={
        "name": "Corse", "source": "import",
        "sessions": [{"date": "2026-12-30", "sport": "running", "title": "Corsa", "description": "x" * 2_100_000}],
    })
    assert response.status_code == 413


def test_patch_parses_before_global_lock(monkeypatch):
    events = []
    conn = SimpleNamespace(transaction=lambda: nullcontext(), cursor=lambda **_: nullcontext(None))
    monkeypatch.setattr(db, "connect", lambda: nullcontext(conn))
    monkeypatch.setattr(programs, "_lock", lambda _: events.append("lock"))
    monkeypatch.setattr(programs, "_draft", lambda *a, **k: {
        "status": "draft", "revision": 1, "name": "Prova", "source": "import",
        "kind": "program", "mode": "new", "inputs": {}, "sessions": [],
    })
    monkeypatch.setattr(programs, "_draft_content", lambda *a, **k: events.append("parse"))
    monkeypatch.setattr(programs, "_save_draft", lambda _, user, value: value)
    monkeypatch.setattr(programs, "public_draft", lambda value: value)
    programs.patch_draft("u", "draft", 1, {"original_yaml": "sessions: []"})
    assert events.index("parse") < events.index("lock")


@pytest.mark.parametrize("path", ["/settings/mcp-tokens", "/account/export"])
def test_jwks_error_is_generic(monkeypatch, path):
    monkeypatch.delenv("DEV_AUTH_BYPASS_USER_ID", raising=False)

    def fail(_):
        raise jwt.PyJWKClientError("simulated-internal-jwks-detail")

    monkeypatch.setattr(auth, "_jwks_client_instance", lambda: SimpleNamespace(get_signing_key_from_jwt=fail))
    response = TestClient(app).get(path, headers={"Authorization": "Bearer placeholder"})
    assert response.status_code == 401
    assert "simulated-internal-jwks-detail" not in response.text


def test_public_500_is_generic(monkeypatch):
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")

    def fail(_):
        raise ValueError("simulated-internal-server-detail")

    monkeypatch.setattr(programs, "list_goals", fail)
    response = TestClient(app, raise_server_exceptions=False).get("/goals")
    assert response.status_code == 500
    assert "simulated-internal-server-detail" not in response.text


def test_goals_preserves_database_service_error(monkeypatch):
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")

    def fail(_):
        raise psycopg.DatabaseError("simulated-database-detail")

    monkeypatch.setattr(programs, "list_goals", fail)
    response = TestClient(app, raise_server_exceptions=False).get("/goals")
    assert response.status_code == 503
    assert response.json()["category"] == "integration_unavailable"


def _session(day="2026-12-30", **extra):
    return {"date": day, "sport": "running", "title": "Corsa", **extra}


@pytest.mark.parametrize(("text", "kind", "line"), [
    ("#" * 2_000_001, parser.TrainingPlanTooLarge, None),
    ("sessions:\n" + "  - x\n" * 2001, parser.TrainingPlanTooLarge, 2002),
    ("sessions: []\nextra: " + "[" * 40 + "]" * 40, parser.TrainingPlanValidationError, 2),
    ("a: &a [*a]\nsessions: []", parser.TrainingPlanValidationError, 1),
    ("big: &b " + "x" * 300_000 + "\nsessions: [*b, *b, *b, *b, *b, *b, *b]", parser.TrainingPlanTooLarge, 2),
    ("sessions:\n  - date: 2026-12-30\n    sport: volo\n    title: x\n", parser.TrainingPlanValidationError, 2),
    ("sessions:\n  - date: [", parser.TrainingPlanValidationError, 2),
    ("sessions: !!bool forse", parser.TrainingPlanValidationError, None),
    ("sessions: !!timestamp domani", parser.TrainingPlanValidationError, None),
])
def test_yaml_limits_say_what_and_where(text, kind, line):
    with pytest.raises(kind) as error:
        parser.parse_plan_text(text)
    assert type(error.value) is kind
    if line:
        assert f"riga {line}" in error.value.errors[0]


def test_a_rejected_file_is_not_echoed_back_in_full():
    step = "      - type: " + "z" * 1000 + "\n"
    text = "sessions:\n  - date: 2026-12-30\n    sport: running\n    title: " + "t" * 100_000 + "\n    steps:\n" + step * 500
    with pytest.raises(parser.TrainingPlanValidationError) as error:
        parser.parse_plan_text(text)
    assert len(error.value.errors) <= parser.MAX_ERRORS
    assert len("".join(error.value.errors)) < 50_000


@pytest.mark.parametrize(("body", "status", "words"), [
    (b'{"name": "x", "inputs": ' + b"[" * 100 + b"]" * 100 + b"}", 422, "livelli"),
    (b'{\n"inputs":\n' + b'{"a":' * 40 + b"1" + b"}" * 41, 422, "riga 3"),
    (b'{"inputs": [' + b"1," * 200_001 + b"1]}", 413, "elementi"),
    (b'{"sessions": [' + b",".join([b"{}"] * 2001) + b"]}", 413, "2000 sedute"),
    (b'"' + b"x" * body_limits.MAX_JSON_BYTES + b'"', 413, "troppo grande"),
])
def test_json_limits_are_checked_before_any_route(monkeypatch, body, status, words):
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    monkeypatch.setattr(db, "connect", lambda: pytest.fail("opened DB for a refused body"))
    response = TestClient(app).post("/plan/drafts", content=body,
                                    headers={"Content-Type": "application/json", "Origin": "http://localhost:3000"})
    assert response.status_code == status
    assert response.json()["category"] == "validation_failed" and words in response.json()["message"]
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_a_body_without_content_length_is_still_bounded():
    chunk = b"x" * (1024 * 1024)
    response = TestClient(app).post("/plan/drafts", content=(chunk for _ in range(8)),
                                    headers={"Content-Type": "application/json"})
    assert response.status_code == 413


def test_structural_characters_inside_strings_do_not_count():
    body_limits.inspect_json(b'{"note": "' + b'[{,\\"' * 100_000 + b'"}')
    body_limits.inspect_json(b'{"note": "' + b'\\"' * 500_000)  # unterminated: one pass, no backtracking


def test_the_yaml_upload_route_answers_413_and_422(monkeypatch):
    monkeypatch.setenv("DEV_AUTH_BYPASS_USER_ID", "u")
    client = TestClient(app)
    for content, status in ((b"#" * 2_000_001, 413), (b"sessions:\n" + b"  - x\n" * 2001, 413),
                            (b"sessions: [", 422), (b"\xff\xfe", 422)):
        response = client.post("/plan/parse", files={"file": ("p.yaml", content, "text/yaml")})
        assert response.status_code == status, response.text


def test_too_many_sessions_are_413_in_the_service(monkeypatch):
    monkeypatch.setattr(db, "connect", lambda: pytest.fail("opened DB for oversized import"))
    with pytest.raises(programs.PlanningError) as error:
        programs.create_draft("u", {"name": "x", "source": "import", "sessions": [_session()] * 2001})
    assert error.value.status == 413
    with pytest.raises(programs.PlanningError) as error:
        programs.patch_draft("u", "d", 1, {"sessions": [_session(description="x" * 2_100_000)]})
    assert error.value.status == 413


def test_a_provider_error_is_not_quoted_to_the_client():
    from training_plan.api import schemas

    out = schemas.DeleteResultOut(
        workout={"scheduled_workout_id": 1, "workout_id": 2, "date": "2026-12-30", "sport": "running", "title": "x"},
        success=False, error="HTTPSConnectionPool(host='simulated-internal-host')")
    assert "simulated-internal-host" not in out.error


def test_no_environment_variable_name_reaches_a_strava_error(monkeypatch):
    from training_plan.strava_sync import StravaAuthError, StravaSync

    for name in ("STRAVA_CLIENT_ID", "STRAVA_CLIENT_SECRET", "STRAVA_REDIRECT_URI"):
        monkeypatch.delenv(name, raising=False)
    for sync in (StravaSync(), StravaSync(client_id="a", client_secret="b")):
        with pytest.raises(StravaAuthError) as error:
            sync.authorize_url()
        assert "STRAVA_" not in str(error.value)
