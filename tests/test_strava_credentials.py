"""Strava's stored state against a real, local-only PostgreSQL (see test_account_profile_db)."""

from __future__ import annotations

import json
import time

import pytest
from cryptography.fernet import Fernet

from training_plan import account, strava_sync
from training_plan.api import user_tokenstore
from training_plan.strava_sync import StravaAuthError, StravaSync

from .test_account_profile_db import pg  # noqa: F401 - fixture
from .test_strava_sync import FakeResponse


@pytest.fixture(autouse=True)
def key(monkeypatch):
    monkeypatch.setenv("TOKEN_ENCRYPTION_KEY", Fernet.generate_key().decode())


def _tokens(**extra):
    return {"access_token": "a1", "refresh_token": "r1", "expires_at": int(time.time()) + 3600, **extra}


def _store(pg, tokens, user="u", shoes=None):
    blob = user_tokenstore._fernet().encrypt(json.dumps({"tokens": tokens, "shoes": shoes}).encode())
    with pg() as conn:
        conn.execute(
            """INSERT INTO strava_credentials (user_id, blob) VALUES (%s, %s)
               ON CONFLICT (user_id) DO UPDATE SET blob = EXCLUDED.blob, needs_reconnect = FALSE""",
            [user, blob],
        )


def _call(work, user="u"):
    with user_tokenstore.materialized_strava_paths(user) as (tokens, shoes):
        sync = StravaSync(client_id="id", client_secret="secret", tokenstore=str(tokens), shoestore=str(shoes))
        return work(sync)


def _status(user="u"):
    return _call(lambda sync: sync.connection_status(), user)


def _bundle(pg, user="u"):
    with pg() as conn:
        row = conn.execute("SELECT blob FROM strava_credentials WHERE user_id = %s", [user]).fetchone()
    return user_tokenstore._open_bundle(bytes(row[0])) if row else None


def _exported():
    return account.export_snapshot("u", None)["data"]["connections"]["strava"]["connected"]


def _read(sync):
    from datetime import date

    return sync.list_activities(date(2026, 1, 1), date(2026, 1, 2))


def test_refusal_survives_the_error_that_reported_it(pg, monkeypatch):
    _store(pg, _tokens())
    assert _status() == {"connected": True, "needs_reconnect": False, "last_sync_at": None}
    assert _exported() is True

    monkeypatch.setattr(strava_sync._SHARED_HTTP_CLIENT, "get", lambda *a, **k: FakeResponse(401, {}))
    with pytest.raises(StravaAuthError):
        _call(_read)
    assert _status()["needs_reconnect"] is True and _status()["connected"] is False
    assert _exported() is False


def test_last_sync_is_stored_without_rewriting_the_tokens(pg, monkeypatch):
    _store(pg, _tokens())
    with pg() as conn:
        before = bytes(conn.execute("SELECT blob FROM strava_credentials").fetchone()[0])
    monkeypatch.setattr(strava_sync._SHARED_HTTP_CLIENT, "get", lambda *a, **k: FakeResponse(200, []))
    _call(_read)
    stamp = _status()["last_sync_at"]
    assert stamp.endswith("+00:00")
    with pg() as conn:
        assert bytes(conn.execute("SELECT blob FROM strava_credentials").fetchone()[0]) == before


def test_a_renewed_token_is_kept_when_the_call_then_fails(pg, monkeypatch):
    _store(pg, _tokens(expires_at=0))
    renewed = {"access_token": "a2", "refresh_token": "r2", "expires_at": int(time.time()) + 3600}
    monkeypatch.setattr(strava_sync._SHARED_HTTP_CLIENT, "post", lambda *a, **k: FakeResponse(200, renewed))
    monkeypatch.setattr(strava_sync._SHARED_HTTP_CLIENT, "get", lambda *a, **k: FakeResponse(500, {}))
    with pytest.raises(StravaAuthError):
        _call(_read)
    assert _bundle(pg)["tokens"]["refresh_token"] == "r2"


def test_a_late_refusal_never_overwrites_fresher_tokens(pg, monkeypatch):
    _store(pg, _tokens(expires_at=0))

    def another_request_wins(*a, **k):
        _store(pg, _tokens(refresh_token="r2"))
        return FakeResponse(400, {"error": "invalid_grant"})

    monkeypatch.setattr(strava_sync._SHARED_HTTP_CLIENT, "post", another_request_wins)
    with pytest.raises(StravaAuthError):
        _call(_read)
    assert _bundle(pg)["tokens"]["refresh_token"] == "r2"
    assert _status()["connected"] is True


def test_unreadable_row_asks_to_reconnect_and_is_preserved(pg):
    with pg() as conn:
        conn.execute("INSERT INTO strava_credentials (user_id, blob) VALUES ('u', %s)", [b"other-key"])
    assert _status() == {"connected": False, "needs_reconnect": True, "last_sync_at": None}
    assert _exported() is False
    with pg() as conn:
        assert bytes(conn.execute("SELECT blob FROM strava_credentials").fetchone()[0]) == b"other-key"


def test_disconnect_is_not_a_reconnect_request(pg, monkeypatch):
    _store(pg, _tokens(), shoes={"retired_gear_ids": ["g1"]})
    monkeypatch.setattr(strava_sync._SHARED_HTTP_CLIENT, "post", lambda *a, **k: FakeResponse(200, {}))
    _call(lambda sync: sync.disconnect())
    assert _status() == {"connected": False, "needs_reconnect": False, "last_sync_at": None}
    assert _exported() is False


def test_legacy_reconnect_metadata_is_backfilled_when_key_becomes_available(pg, monkeypatch):
    key = user_tokenstore._fernet()
    blob = key.encrypt(json.dumps({"tokens": _tokens(needs_reconnect=True), "shoes": None}).encode())
    with pg() as conn:
        conn.execute("INSERT INTO strava_credentials (user_id, blob, needs_reconnect) VALUES ('u', %s, NULL)", [blob])
    user_tokenstore.ensure_schema()
    monkeypatch.delenv("TOKEN_ENCRYPTION_KEY")
    assert _exported() is False
    with pg() as conn:
        assert conn.execute("SELECT blob, needs_reconnect FROM strava_credentials").fetchone() == (blob, True)


def test_late_strava_refresh_does_not_restore_deleted_credentials(pg):
    _store(pg, _tokens())
    with user_tokenstore.materialized_strava_paths("u") as (tokens, _):
        assert tokens.exists()
        account.delete_rows("u", email=None, was_admin=False)
        tokens.write_text(json.dumps(_tokens(refresh_token="renewed")))
    assert _bundle(pg) is None
