import uuid

import pytest

from training_plan import admins
from training_plan.api.auth import AuthError, current_claims


@pytest.fixture(autouse=True)
def _no_bypass(monkeypatch):
    monkeypatch.delenv("DEV_AUTH_BYPASS_USER_ID", raising=False)


def test_dev_test_token_accepted_with_env(monkeypatch):
    monkeypatch.setenv("PASSO_DEV_TEST_USERS", "1")
    u = str(uuid.uuid4())
    claims = current_claims(f"Bearer dev-test:{u}")
    assert claims == {"sub": f"dev-test-{u}", "email": f"dev-test-{u[:8]}@example.invalid"}


def test_dev_test_token_rejected_without_env(monkeypatch):
    monkeypatch.delenv("PASSO_DEV_TEST_USERS", raising=False)
    monkeypatch.setenv("SUPABASE_URL", "http://127.0.0.1:9")
    with pytest.raises(Exception) as exc:
        current_claims(f"Bearer dev-test:{uuid.uuid4()}")
    assert not isinstance(exc.value, KeyError)


@pytest.mark.parametrize(
    "bad",
    [
        "dev-test:",
        "dev-test:not-a-uuid",
        f"dev-test:{uuid.uuid1()}",
        f"dev-test:{str(uuid.uuid4()).upper()}",
        f"dev-test:{uuid.uuid4().hex}",
        f"dev-test:{uuid.uuid4()}x",
        "dev-test:../../etc",
    ],
)
def test_malformed_dev_test_tokens_rejected(monkeypatch, bad):
    monkeypatch.setenv("PASSO_DEV_TEST_USERS", "1")
    monkeypatch.setenv("SUPABASE_URL", "http://127.0.0.1:9")
    with pytest.raises(Exception):
        current_claims(f"Bearer {bad}")


def test_missing_header_still_rejected(monkeypatch):
    monkeypatch.setenv("PASSO_DEV_TEST_USERS", "1")
    with pytest.raises(AuthError):
        current_claims(None)


def test_dev_test_user_never_admin(monkeypatch):
    u = f"dev-test-{uuid.uuid4()}"
    monkeypatch.setenv("PASSO_ADMIN_USER_IDS", u)
    assert admins.is_admin(u, f"{u}@example.invalid") is False


def test_dev_athlete_rejected_without_env(monkeypatch):
    import pytest
    from training_plan.api import auth
    monkeypatch.delenv("PASSO_DEV_TEST_USERS", raising=False)
    monkeypatch.delenv("DEV_AUTH_BYPASS_USER_ID", raising=False)
    monkeypatch.setattr(auth, "_jwks_client_instance", lambda: (_ for _ in ()).throw(auth.AuthError("no jwks")))
    with pytest.raises(Exception):
        auth.current_claims("Bearer dev-athlete")


def test_dev_athlete_accepted_with_env(monkeypatch):
    from training_plan.api import auth
    monkeypatch.setenv("PASSO_DEV_TEST_USERS", "1")
    monkeypatch.delenv("DEV_AUTH_BYPASS_USER_ID", raising=False)
    assert auth.current_claims("Bearer dev-athlete")["sub"] == "dev-athlete"
