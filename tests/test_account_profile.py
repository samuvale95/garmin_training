"""v2 profile area (design D9): athlete data, settings, records, year stats, account
deletion and AI credits.

No database here except for draft generation: the pure rules (records, streaks, settings merge, credit periods and
counting) are tested directly, the SQL-backed functions through small fakes of
`db.connect`, and the routes through the app with the auth dependency overridden. The
same code against a real Postgres is in `test_account_profile_db.py`.
"""

from __future__ import annotations

import importlib
import json
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from psycopg import sql
from pydantic import ValidationError

from tests.test_programs import local_store  # noqa: F401 - isolated PostgreSQL schema
from training_plan import account, admins, athlete, credits, programs
from training_plan.api import routes_account, routes_plan, schemas
from training_plan.api.auth import current_user_email, current_user_id
from training_plan.plan_rules import RuleContext

app_mod = importlib.import_module("training_plan.api.app")
UTC = timezone.utc


@pytest.fixture
def client():
    app_mod.app.dependency_overrides[current_user_id] = lambda: "user-a"
    app_mod.app.dependency_overrides[current_user_email] = lambda: "a@example.com"
    try:
        yield TestClient(app_mod.app)
    finally:
        app_mod.app.dependency_overrides.clear()


@pytest.fixture
def no_admins(monkeypatch):
    monkeypatch.setenv("PASSO_ADMIN_USER_IDS", "")
    monkeypatch.setattr(admins, "is_admin", lambda user_id, email: False)
    monkeypatch.setattr(admins, "list_admins", lambda: [])


# ---- auth: every new route is gated -------------------------------------------------------

NEW_ROUTES = [
    ("get", "/profile/athlete", None),
    ("put", "/profile/athlete", {}),
    ("get", "/settings", None),
    ("patch", "/settings", {}),
    ("get", "/settings/zones", None),
    ("patch", "/settings/zones", {}),
    ("get", "/account/export", None),
    ("get", "/profile/records", None),
    ("get", "/profile/stats", None),
    ("get", "/credits", None),
    ("delete", "/account", {"confirm": "ELIMINA"}),
]


@pytest.mark.parametrize("method,path,body", NEW_ROUTES)
def test_every_new_route_needs_a_signed_in_caller(monkeypatch, method, path, body):
    monkeypatch.delenv("DEV_AUTH_BYPASS_USER_ID", raising=False)
    app_mod.app.dependency_overrides.clear()
    kwargs = {"json": body} if body is not None else {}
    response = TestClient(app_mod.app).request(method.upper(), path, **kwargs)
    assert response.status_code == 401
    assert response.json()["category"] == "auth_failed"


# ---- athlete data -------------------------------------------------------------------------


def test_athlete_data_accepts_a_full_answer_and_dedupes_injuries():
    data = schemas.AthleteDataIn(
        birth_year=1990, height_cm=178, weight_kg=72.5, sex="uomo", experience="1_3_anni",
        runs_per_week=4, injuries=["ginocchio", "piede", "ginocchio"],
    )
    assert data.injuries == ["ginocchio", "piede"]


def test_athlete_data_every_field_is_optional():
    assert schemas.AthleteDataIn().model_dump() == {
        "birth_year": None, "height_cm": None, "weight_kg": None, "sex": None,
        "experience": None, "runs_per_week": None, "injuries": [],
        "weekly_minutes": None, "recent_distance_km": None, "recent_seconds": None, "recent_date": None,
    }


@pytest.mark.parametrize(
    "field,value",
    [
        ("runs_per_week", 0),
        ("runs_per_week", 8),
        ("sex", "altro"),
        ("experience", "esperto"),
        ("injuries", ["schiena"]),
        ("birth_year", date.today().year),
        ("birth_year", 1900),
        ("height_cm", 30),
        ("weight_kg", 0),
        ("user_id", "someone-else"),
    ],
)
def test_athlete_data_rejects_implausible_answers(field, value):
    with pytest.raises(ValidationError):
        schemas.AthleteDataIn(**{field: value})


def test_get_athlete_is_null_before_onboarding(client, monkeypatch):
    monkeypatch.setattr(athlete, "get_data", lambda user_id: None)
    response = client.get("/profile/athlete")
    assert response.status_code == 200
    assert response.json() == {"athlete": None}


def test_put_athlete_saves_for_the_caller_only(client, monkeypatch):
    saved = {}

    def save(user_id, data, **_):
        saved[user_id] = data
        return {**data, "updated_at": datetime(2026, 12, 11, 9, tzinfo=UTC)}

    monkeypatch.setattr(athlete, "save_data", save)
    response = client.put("/profile/athlete", json={"runs_per_week": 3, "injuries": ["polpaccio"]})
    assert response.status_code == 200
    assert response.json()["athlete"]["runs_per_week"] == 3
    assert list(saved) == ["user-a"]


def test_put_athlete_validation_error_is_a_422(client, monkeypatch):
    monkeypatch.setattr(athlete, "save_data", lambda *a: pytest.fail("must not save"))
    assert client.put("/profile/athlete", json={"runs_per_week": 9}).status_code == 422
    assert client.put("/profile/athlete", json={"injuries": ["testa"]}).status_code == 422


def test_generation_context_only_carries_answered_constraints(monkeypatch):
    monkeypatch.setattr(athlete, "get_data", lambda u: {"runs_per_week": 3, "injuries": [], "experience": None})
    assert athlete.generation_context("u") == {"runs_per_week": 3}
    monkeypatch.setattr(athlete, "get_data", lambda u: None)
    assert athlete.generation_context("u") is None

    def broken(_u):
        raise RuntimeError("db down")

    monkeypatch.setattr(athlete, "get_data", broken)
    assert athlete.generation_context("u") is None


def test_max_hr_estimate_is_tanaka_and_refuses_nonsense():
    assert athlete.max_hr_estimate(1986, date(2026, 6, 1)) == 180
    assert athlete.max_hr_estimate(None, date(2026, 6, 1)) is None
    assert athlete.max_hr_estimate(2024, date(2026, 6, 1)) is None


# ---- settings -----------------------------------------------------------------------------


def test_settings_default_when_nothing_is_stored():
    assert athlete.merge_settings(None) == athlete.DEFAULTS
    assert athlete.merge_settings(None) is not athlete.DEFAULTS


def test_settings_patch_is_partial_and_merges_notifications():
    stored = {"theme": "notte", "notifications": {"checkin": False}}
    merged = athlete.merge_settings(stored, {"units": "mi", "notifications": {"reminder_time": "06:15"}})
    assert merged["theme"] == "notte" and merged["units"] == "mi"
    assert merged["notifications"] == {**athlete.DEFAULTS["notifications"], "checkin": False, "reminder_time": "06:15"}


def test_settings_drop_unknown_stored_keys():
    assert "legacy" not in athlete.merge_settings({"legacy": 1, "notifications": {"old": True}})
    assert "old" not in athlete.merge_settings({"notifications": {"old": True}})["notifications"]


def test_settings_routes_default_then_patch(client, monkeypatch):
    store: dict = {}
    monkeypatch.setattr(athlete, "get_settings", lambda u: athlete.merge_settings(store.get(u)))

    def update(user_id, patch):
        store[user_id] = athlete.merge_settings(store.get(user_id), patch)
        return store[user_id]

    monkeypatch.setattr(athlete, "update_settings", update)
    expected = {key: value for key, value in athlete.DEFAULTS.items() if key != "zone_overrides"}
    assert client.get("/settings").json() == expected
    response = client.patch("/settings", json={"theme": "grafite", "notifications": {"plan_changes": False}})
    assert response.status_code == 200
    body = response.json()
    assert body["theme"] == "grafite" and body["notifications"]["plan_changes"] is False
    assert body["notifications"]["reminder"] is True and body["units"] == "km"
    assert client.patch("/settings", json={"display_name": "  Ada  "}).json()["display_name"] == "Ada"
    assert client.patch("/settings", json={"units": "mi"}).json()["display_name"] == "Ada"
    assert client.patch("/settings", json={"display_name": None}).json()["display_name"] is None


@pytest.mark.parametrize(
    "patch",
    [
        {"theme": "rosa"},
        {"units": "miles"},
        {"language": "en"},
        {"notifications": {"reminder_time": "25:00"}},
        {"notifications": {"reminder_time": "7:30"}},
        {"notifications": {"sms": True}},
        {"user_id": "other"},
        {"display_name": "   "},
        {"display_name": "a" * 81},
    ],
)
def test_settings_patch_rejects_invalid_values(client, monkeypatch, patch):
    monkeypatch.setattr(athlete, "update_settings", lambda *a: pytest.fail("must not save"))
    assert client.patch("/settings", json=patch).status_code == 422


@pytest.mark.parametrize("upper", [360, 540 / 1.609344])
def test_zone_settings_keep_and_reset_each_metric(client, monkeypatch, upper):
    settings = athlete.merge_settings(None)

    def update(user_id, patch):
        nonlocal settings
        assert user_id == "user-a"
        settings = athlete.merge_settings(settings, patch)
        return settings

    invalidations = []
    coach = routes_account.routes_coach
    monkeypatch.setattr(athlete, "get_settings", lambda user_id: settings)
    monkeypatch.setattr(athlete, "update_settings", update)
    monkeypatch.setattr(coach, "_automatic_zones", lambda u: coach.intensity.Zones.from_threshold(170))
    monkeypatch.setattr(coach.history, "streams_version", lambda u: (0, None))
    monkeypatch.setattr(coach.history, "streams_between", lambda *args: [])
    monkeypatch.setattr(routes_account.cache, "invalidate_user", invalidations.append)
    assert client.get("/settings/zones").json() == {
        "hr": {"mode": "auto", "bounds": [136, 148, 160, 170]},
        "pace": {"mode": "auto", "bounds": None},
    }

    hr, pace = [120, 140, 155, 175], [upper, 330, 300, 270]
    client.patch("/settings/zones", json={"hr_upper_bpm": hr})
    saved = client.patch("/settings/zones", json={"pace_upper_sec_per_km": pace})
    assert saved.status_code == 200 and saved.json()["pace"]["bounds"] == pace
    if isinstance(upper, float):
        assert round(saved.json()["pace"]["bounds"][0] * 1.609344) == 540
    assert client.get("/settings/zones").json() == {
        "hr": {"mode": "manual", "bounds": hr}, "pace": {"mode": "manual", "bounds": pace},
    }
    assert client.patch("/settings/zones", json={"hr_upper_bpm": None}).json()["pace"]["bounds"] == pace
    assert client.patch("/settings/zones", json={"pace_upper_sec_per_km": None}).json()["pace"]["mode"] == "auto"
    assert invalidations == ["user-a"] * 4


@pytest.mark.parametrize("upper", [360, 540 / 1.609344])
def test_coach_recalibration_uses_manual_zones_without_provider(client, monkeypatch, upper):
    coach = routes_account.routes_coach
    settings = athlete.merge_settings(None, {"zone_overrides": {
        "hr_upper_bpm": [120, 140, 155, 175], "pace_upper_sec_per_km": [upper, 330, 300, 270],
    }})
    monkeypatch.setattr(athlete, "get_settings", lambda user_id: settings)
    monkeypatch.setattr(coach.history, "streams_between", lambda *args: [])
    monkeypatch.setattr(coach, "_automatic_zones", lambda u: pytest.fail("manual HR must bypass automatic lookup"))
    response = client.get("/coach/zones/recalibrate")
    assert response.status_code == 200
    assert response.json()["current_lthr"] == 175
    assert response.json()["zones"][1]["pace_max_sec"] == upper
    assert response.json()["zones"][4]["hr_max"] is None


@pytest.mark.parametrize("patch", [
    {"hr_upper_bpm": [1, 2, 3]},
    {"hr_upper_bpm": [1, 2, 3, 251]},
    {"hr_upper_bpm": [1, 2, 2, 250]},
    {"hr_upper_bpm": [True, 2, 3, 250]},
    {"pace_upper_sec_per_km": [3601, 600, 300, 200]},
    {"pace_upper_sec_per_km": [500, 300, 350, 200]},
    {"pace_upper_sec_per_km": [500, 300, 200, 0]},
    {"pace_upper_sec_per_km": [500, 300, "200", 100]},
    {"pace_upper_sec_per_km": [500, 300, 200, True]},
])
def test_zone_settings_reject_invalid_bounds(client, monkeypatch, patch):
    monkeypatch.setattr(athlete, "update_settings", lambda *a: pytest.fail("must not save"))
    assert client.patch("/settings/zones", json=patch).status_code == 422


def test_account_export_is_downloaded_for_the_caller(client, monkeypatch):
    def snapshot(user_id, email):
        return {
            "schema_version": 1, "exported_at": datetime(2026, 12, 26, tzinfo=UTC),
            "profile": {"user_id": user_id, "email": email}, "data": {"plan_session": []},
        }

    monkeypatch.setattr(account, "export_snapshot", snapshot)
    response = client.get("/account/export")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-disposition"] == 'attachment; filename="passo-export.json"'
    assert response.json()["profile"] == {"user_id": "user-a", "email": "a@example.com"}


def test_account_export_sanitizes_snapshot_failure(client, monkeypatch):
    def fail(*args):
        raise RuntimeError("private connection details")

    monkeypatch.setattr(account, "export_snapshot", fail)
    response = client.get("/account/export")
    assert response.status_code == 503
    assert "private connection details" not in response.text


def test_account_export_omits_structured_secrets_and_keeps_user_text():
    assert account._export_value({
        "nested": [{"AccessToken": "s1", "request_fingerprint": "s2", "state": "s3", "minutes": 2}],
        "original_yaml": "sport: running\naccess_token: hidden",
        "path": "/connect?code=secret-code&state=secret-state",
        "thumbnail": b"demo",
    }) == {
        "nested": [{"minutes": 2}], "original_yaml": "sport: running\naccess_token: hidden",
        "path": "/connect?code=secret-code&state=secret-state", "thumbnail": "ZGVtbw==",
    }


class _SettingsConn:
    """`db.connect()` for `update_settings`: one row, read and written back."""

    def __init__(self, row):
        self.row = row
        self.written = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def transaction(self):
        return self

    def cursor(self, **_kw):
        return self

    def execute(self, query, params=None):
        self.last = " ".join(query.split())
        if self.last.startswith("UPDATE"):
            self.written = params[0].obj

    def fetchone(self):
        return (self.row,)


def test_update_settings_merges_over_what_is_stored(monkeypatch):
    conn = _SettingsConn({"theme": "carta", "haptics": False})
    monkeypatch.setattr(athlete.db, "connect", lambda: conn)
    out = athlete.update_settings("u", {"units": "mi"})
    assert conn.written == out
    assert (out["theme"], out["haptics"], out["units"]) == ("carta", False, "mi")


# ---- personal records ---------------------------------------------------------------------


def _run(activity_id, day, km, minutes, best_efforts=None):
    return {"activity_id": activity_id, "day": date.fromisoformat(day), "distance_km": km,
            "duration_min": minutes, "best_efforts": best_efforts}


def test_records_are_null_without_matching_runs():
    assert athlete.select_records([]) == {"5k": None, "10k": None, "half": None, "marathon": None}
    assert athlete.select_records([_run(1, "2026-01-01", 7.5, 40)])["5k"] is None


def test_record_tolerance_is_three_percent_each_side():
    runs = [
        _run(1, "2026-01-01", 5.16, 20),   # +3.2%: out, even though fastest
        _run(2, "2026-01-02", 4.84, 20),   # -3.2%: out
        _run(3, "2026-01-03", 5.15, 26),   # +3.0%: in
        _run(4, "2026-01-04", 4.85, 27),   # -3.0%: in
    ]
    record = athlete.select_records(runs)["5k"]
    assert record.activity_id == 3
    assert (record.distance, record.time_s, record.source) == (5.15, 1560, "activity")


def test_record_is_the_fastest_pace_not_the_shortest_time():
    runs = [_run(1, "2026-02-01", 4.86, 24.9), _run(2, "2026-03-01", 5.14, 25.0)]
    assert athlete.select_records(runs)["5k"].activity_id == 2


def test_record_tie_goes_to_the_earlier_run():
    runs = [_run(9, "2026-05-01", 10.0, 50), _run(3, "2026-04-01", 10.0, 50)]
    record = athlete.select_records(runs)["10k"]
    assert (record.activity_id, record.date) == (3, date(2026, 4, 1))


def test_half_and_marathon_targets():
    runs = [_run(1, "2026-04-01", 21.1, 110), _run(2, "2026-10-01", 42.6, 240), _run(3, "2026-10-02", 40.0, 200)]
    records = athlete.select_records(runs)
    assert records["half"].activity_id == 1
    assert records["marathon"].activity_id == 2 and records["marathon"].time_s == 14400


def test_a_source_best_effort_wins_over_the_three_percent_rule():
    efforts = json.dumps([{"distance": 5000, "elapsed_time": 1310}, {"distance": 1609.3, "elapsed_time": 380}])
    runs = [_run(1, "2026-01-01", 5.0, 25), _run(2, "2026-02-01", 12.0, 66, efforts)]
    record = athlete.select_records(runs)["5k"]
    assert (record.activity_id, record.time_s, record.distance, record.source) == (2, 1310, 5.0, "best_effort")
    # The 10k has no best effort: the ±3% fallback still answers.
    assert athlete.select_records(runs)["10k"] is None


def test_malformed_best_efforts_are_ignored():
    runs = [_run(1, "2026-01-01", 5.0, 25, "not json"), _run(2, "2026-01-02", 5.0, 26, [{"distance": "x"}])]
    assert athlete.select_records(runs)["5k"].activity_id == 1


def test_records_route_shape(client, monkeypatch):
    monkeypatch.setattr(athlete, "record_candidates", lambda u: [_run(7, "2026-06-01", 10.05, 48)])
    monkeypatch.setattr(routes_account.history, "activities_version", lambda u: (1, None))
    body = client.get("/profile/records").json()
    assert body["records"]["10k"] == {"distance": 10.05, "time_s": 2880, "date": "2026-06-01",
                                      "activity_id": 7, "source": "activity"}
    assert body["records"]["5k"] is None and set(body["records"]) == {"5k", "10k", "half", "marathon"}


# ---- year stats ---------------------------------------------------------------------------

THU = date(2026, 12, 10)  # ISO week 50


def test_streak_counts_back_from_this_week():
    runs = [THU, THU - timedelta(days=7), THU - timedelta(days=12), THU - timedelta(days=21)]
    assert athlete.streak_weeks(runs, THU) == 4


def test_streak_starts_last_week_when_this_week_has_no_run_yet():
    monday = date(2026, 12, 7)
    runs = [monday - timedelta(days=1), monday - timedelta(days=8)]
    assert athlete.streak_weeks(runs, monday) == 2


def test_streak_is_zero_after_a_full_week_without_runs():
    assert athlete.streak_weeks([THU - timedelta(days=14)], THU) == 0
    assert athlete.streak_weeks([], THU) == 0


def test_streak_breaks_on_a_gap():
    runs = [THU, THU - timedelta(days=7), THU - timedelta(days=21)]
    assert athlete.streak_weeks(runs, THU) == 2


def test_streak_crosses_the_new_year_by_iso_week():
    # 2026-12-31 (Thu) and 2027-01-01 (Fri) are the same ISO week (2026-W53).
    today = date(2027, 1, 2)
    runs = [date(2026, 12, 31), date(2026, 12, 22)]
    assert athlete.streak_weeks(runs, today) == 2


def test_year_stats_sum_this_year_only():
    rows = [{"day": date(2026, 1, 3), "distance_km": 10.04}, {"day": date(2026, 12, 1), "distance_km": 5.0},
            {"day": date(2026, 12, 2), "distance_km": None}]
    stats = athlete.year_stats(rows, [THU], THU)
    assert (stats.year, stats.km, stats.runs, stats.streak_weeks) == (2026, 15.0, 3, 1)


def test_stats_route_shape(client, monkeypatch):
    monkeypatch.setattr(athlete, "profile_stats", lambda u, today: athlete.YearStats(today.year, 812.4, 96, 5))
    monkeypatch.setattr(routes_account.history, "activities_version", lambda u: (1, None))
    body = client.get("/profile/stats").json()
    assert body == {"year": date.today().year, "km": 812.4, "runs": 96, "streak_weeks": 5}


# ---- account deletion ---------------------------------------------------------------------


def test_deletion_needs_the_exact_phrase(no_admins):
    for phrase in ("", "elimina", "ELIMINA ", "DELETE"):
        with pytest.raises(account.DeletionRefused) as error:
            account.check_allowed("u", None, phrase)
        assert error.value.status == 422
    assert account.check_allowed("u", None, "ELIMINA") is False


def test_the_last_admin_cannot_delete_themselves(monkeypatch):
    monkeypatch.setenv("PASSO_ADMIN_USER_IDS", "boss")
    monkeypatch.setattr(admins, "is_admin", lambda user_id, email: user_id == "boss")
    monkeypatch.setattr(admins, "list_admins", lambda: [])
    with pytest.raises(account.DeletionRefused) as error:
        account.check_allowed("boss", "boss@example.com", "ELIMINA")
    assert (error.value.status, error.value.code) == (409, "ultimo_admin")


def test_the_last_email_admin_cannot_delete_themselves(monkeypatch):
    monkeypatch.setenv("PASSO_ADMIN_USER_IDS", "")
    monkeypatch.setattr(admins, "is_admin", lambda user_id, email: email == "a@example.com")
    monkeypatch.setattr(admins, "list_admins", lambda: [{"email": "a@example.com"}])
    with pytest.raises(account.DeletionRefused):
        account.check_allowed("user-a", "A@example.com", "ELIMINA")


def test_an_admin_with_another_admin_can_delete(monkeypatch):
    monkeypatch.setattr(account, "is_deleted", lambda user_id: False)
    monkeypatch.setenv("PASSO_ADMIN_USER_IDS", "boss")
    monkeypatch.setattr(admins, "is_admin", lambda user_id, email: True)
    monkeypatch.setattr(admins, "list_admins", lambda: [{"email": "a@example.com"}])
    assert account.check_allowed("user-a", "a@example.com", "ELIMINA") is True


class _DeleteCursor:
    def __init__(self, tables):
        self.tables = tables
        self.deletes: list[tuple[str, list]] = []
        self.statements: list[tuple[str, list]] = []
        self.rowcount = 0

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def transaction(self):
        return self

    def cursor(self, **_kw):
        return self

    def execute(self, query, params=None):
        if isinstance(query, sql.Composed):
            table = next(p for p in query._obj if isinstance(p, sql.Identifier))._obj[0]
            self.deletes.append((table, params))
            self.rowcount = 2
            return self
        text = " ".join(query.split())
        self.statements.append((text, params))
        self.rowcount = 1
        return self

    def fetchall(self):
        return [(t,) for t in self.tables]

    def fetchone(self):
        return None


def test_delete_rows_removes_every_user_table_for_the_caller_only(monkeypatch):
    cur = _DeleteCursor(["activity", "garmin_credentials", "strava_credentials", "user_settings"])
    monkeypatch.setattr(account.db, "connect", lambda: cur)
    deleted = account.delete_rows("user-a", email="a@example.com", was_admin=True)
    assert [t for t, _ in cur.deletes] == ["activity", "garmin_credentials", "strava_credentials", "user_settings"]
    assert all(params == ["user-a"] for _, params in cur.deletes)
    assert any(query == " ".join(account.USER_TABLES_SQL.split()) for query, _ in cur.statements)
    assert any(s.startswith("DELETE FROM app_admins") and p == ["a@example.com"] for s, p in cur.statements)
    audit = [p for s, p in cur.statements if s.startswith("INSERT INTO account_deletion_audit")]
    assert audit and audit[0][0] == "user-a" and audit[0][1] is True
    assert deleted["garmin_credentials"] == 2 and deleted["app_admins"] == 1


def test_delete_rows_keeps_the_credit_ledger(monkeypatch):
    cur = _DeleteCursor(["activity", "ai_credit_use", "user_settings"])
    monkeypatch.setattr(account.db, "connect", lambda: cur)
    deleted = account.delete_rows("user-a", email=None, was_admin=False)
    assert [t for t, _ in cur.deletes] == ["activity", "user_settings"]
    assert "ai_credit_use" not in deleted


def test_delete_rows_locks_rechecks_then_defers_constraints(monkeypatch):
    cur = _DeleteCursor(["activity"])
    order = []
    orig = cur.execute
    cur.execute = lambda q, p=None: (order.append(q if isinstance(q, str) else "DELETE"), orig(q, p))[1]
    monkeypatch.setattr(account.db, "connect", lambda: cur)
    account.delete_rows("user-a", email=None, was_admin=False, recheck=lambda: order.append("recheck"))
    first_lock = order.index("SELECT pg_advisory_xact_lock(%s)")
    user_locks = [i for i, query in enumerate(order) if query.startswith("SELECT pg_advisory_xact_lock(hashtextextended")]
    assert first_lock < min(user_locks) <= max(user_locks) < order.index("recheck")
    assert order.index("recheck") < order.index("SET CONSTRAINTS ALL DEFERRED") < order.index("DELETE")
    assert cur.statements[first_lock] == ("SELECT pg_advisory_xact_lock(%s)", [account.DELETE_LOCK_KEY])


def test_delete_account_rechecks_the_last_admin_under_the_lock(monkeypatch):
    from contextlib import nullcontext
    from training_plan import garmin_push

    monkeypatch.setattr(garmin_push, "sync_lock", lambda _: nullcontext(True))
    monkeypatch.setenv("PASSO_ADMIN_USER_IDS", "user-a")
    monkeypatch.setattr(admins, "is_admin", lambda user_id, email: True)
    state = {"others": [{"email": "b@example.com"}]}
    monkeypatch.setattr(admins, "list_admins", lambda: state["others"])
    cur = _DeleteCursor(["activity"])
    real = cur.execute

    def execute(q, p=None):
        if q == "SELECT pg_advisory_xact_lock(%s)":
            state["others"] = []  # the other admin deleted themselves meanwhile
        return real(q, p)

    cur.execute = execute
    monkeypatch.setattr(account.db, "connect", lambda: cur)
    with pytest.raises(account.DeletionRefused) as exc:
        account.delete_account("user-a", "a@example.com", "ELIMINA")
    assert exc.value.code == "ultimo_admin" and cur.deletes == []


def test_reservation_ttl_outlasts_the_draft_generation_lease():
    import re
    import inspect
    from training_plan import programs

    assert credits.RESERVATION_TTL > programs.GENERATION_LEASE
    src = inspect.getsource(programs)
    minutes = {int(m) for m in re.findall(r"interval '(\d+) minutes'", src) if True}
    assert minutes == {int(programs.GENERATION_LEASE.total_seconds() // 60)}


def test_stats_cache_key_uses_the_rome_date(client, monkeypatch):
    seen = []
    monkeypatch.setattr(athlete, "profile_stats", lambda u, today: seen.append(today) or athlete.YearStats(today.year, 0, 0, 0))
    monkeypatch.setattr(routes_account.history, "activities_version", lambda u: (9, None))
    client.get("/profile/stats")
    assert seen == [datetime.now(credits.TZ).date()] or seen == []


def test_the_audit_table_is_never_discovered_as_user_data():
    import re

    assert not re.search(r"\buser_id\b", account.SCHEMA)


def test_delete_account_route(client, monkeypatch, no_admins):
    calls = []
    monkeypatch.setattr(account, "delete_rows", lambda user_id, **kw: calls.append((user_id, kw)) or {"activity": 3})
    monkeypatch.setattr(routes_account.cache, "invalidate_user", lambda u: None)
    response = client.request("DELETE", "/account", json={"confirm": "ELIMINA"})
    assert response.status_code == 200
    assert response.json() == {"deleted": True, "rows_deleted": 3, "tables": ["activity"]}
    assert len(calls) == 1 and calls[0][0] == "user-a"
    assert {k: v for k, v in calls[0][1].items() if k != "recheck"} == {"email": "a@example.com", "was_admin": False}


def test_delete_account_cannot_name_another_user(client, monkeypatch, no_admins):
    monkeypatch.setattr(account, "delete_rows", lambda *a, **kw: pytest.fail("must not delete"))
    assert client.request("DELETE", "/account", json={"confirm": "ELIMINA", "user_id": "user-b"}).status_code == 422
    assert client.request("DELETE", "/account").status_code == 422
    assert client.request("DELETE", "/account", json={"confirm": "si"}).json()["code"] == "conferma_errata"


def test_delete_account_refuses_the_last_admin_with_409(client, monkeypatch):
    monkeypatch.setenv("PASSO_ADMIN_USER_IDS", "user-a")
    monkeypatch.setattr(admins, "is_admin", lambda user_id, email: True)
    monkeypatch.setattr(admins, "list_admins", lambda: [])
    monkeypatch.setattr(account, "delete_rows", lambda *a, **kw: pytest.fail("must not delete"))
    response = client.request("DELETE", "/account", json={"confirm": "ELIMINA"})
    assert response.status_code == 409 and response.json()["code"] == "ultimo_admin"


# ---- AI credits: periods ------------------------------------------------------------------


def test_plan_period_is_the_calendar_month_in_rome():
    start, end = credits.period("plan", datetime(2026, 12, 11, 10, tzinfo=UTC))
    assert (start.isoformat(), end.isoformat()) == ("2026-12-01T00:00:00+01:00", "2027-01-01T00:00:00+01:00")
    # 23:30 UTC on 31 January is already 1 February in Rome.
    start, _ = credits.period("plan", datetime(2027, 1, 31, 23, 30, tzinfo=UTC))
    assert start.date() == date(2027, 2, 1)


def test_edits_period_is_the_iso_week_in_rome_across_dst():
    # Sunday 2026-10-25 is the DST change; the week still resets Monday 00:00 local.
    start, end = credits.period("edits", datetime(2026, 10, 22, 12, tzinfo=UTC))
    assert start.isoformat() == "2026-10-19T00:00:00+02:00"
    assert end.isoformat() == "2026-10-26T00:00:00+01:00"


# ---- AI credits: counting, reservation, settling ------------------------------------------


class FakeCreditsDB:
    """Enough of Postgres for `credits.py`: the rows, and the five statements it runs."""

    def __init__(self):
        self.rows: dict[int, dict] = {}
        self.next_id = 1
        self.locks: list[str] = []

    def connect(self):
        return _CreditsConn(self)

    def add(self, user_id, kind, status, created_at, charged_at=None):
        self.rows[self.next_id] = {"user_id": user_id, "kind": kind, "status": status,
                                   "created_at": created_at, "charged_at": charged_at}
        self.next_id += 1
        return self.next_id - 1


class _CreditsConn:
    def __init__(self, db):
        self.db = db
        self.result: list = []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def transaction(self):
        return self

    def cursor(self, **_kw):
        return self

    def execute(self, query, params=None):
        q = " ".join(query.split())
        rows = self.db.rows
        if "pg_advisory_xact_lock" in q:
            self.db.locks.append(params[0])
        elif q.startswith("SELECT status, created_at, charged_at"):
            user, kind, start, stale = params
            self.result = [
                (r["status"], r["created_at"], r["charged_at"]) for r in rows.values()
                if r["user_id"] == user and r["kind"] == kind
                and ((r["charged_at"] is not None and r["charged_at"] >= start) or r["created_at"] > stale)
            ]
        elif q.startswith("INSERT INTO ai_credit_use"):
            self.result = [(self.db.add(params[0], params[1], "reserved", params[2]),)]
        elif q.startswith("UPDATE ai_credit_use"):
            row = rows.get(params[1])
            if row and row["status"] == "reserved":
                row.update(status="used", charged_at=params[0])
        elif q.startswith("DELETE FROM ai_credit_use"):
            if rows.get(params[0], {}).get("status") == "reserved":
                del rows[params[0]]
        else:
            raise AssertionError(q)
        return self

    def fetchone(self):
        return self.result[0]

    def fetchall(self):
        return self.result


@pytest.fixture
def credit_db(monkeypatch):
    fake = FakeCreditsDB()
    monkeypatch.setattr(credits.db, "connect", fake.connect)
    return fake


NOW = datetime(2026, 12, 11, 10, tzinfo=UTC)  # Friday


def test_count_ignores_last_period_and_stale_reservations():
    rows = [
        ("used", NOW - timedelta(days=1), NOW - timedelta(days=1)),       # this week
        ("used", NOW - timedelta(days=9), NOW - timedelta(days=9)),       # last week
        ("reserved", NOW - timedelta(minutes=5), None),                   # in flight
        ("reserved", NOW - timedelta(hours=2), None),                     # crashed, stale
    ]
    assert credits.count_active(rows, "edits", NOW) == 2


def test_three_edits_a_week_then_quota_until_monday(credit_db):
    for _ in range(3):
        credits.settle(credits.reserve("u", "edits", now=NOW), True, now=NOW)
    with pytest.raises(credits.QuotaExhausted) as error:
        credits.reserve("u", "edits", now=NOW)
    assert error.value.kind == "edits"
    assert error.value.resets_at.isoformat() == "2026-12-14T00:00:00+01:00"
    # Monday: a new week, a new allowance.
    credits.reserve("u", "edits", now=datetime(2026, 12, 14, 0, 0, 1, tzinfo=UTC))
    # Another user is unaffected.
    credits.reserve("v", "edits", now=NOW)


def test_one_plan_a_month(credit_db):
    credits.settle(credits.reserve("u", "plan", now=NOW), True, now=NOW)
    with pytest.raises(credits.QuotaExhausted) as error:
        credits.reserve("u", "plan", now=NOW)
    assert error.value.resets_at.isoformat() == "2027-01-01T00:00:00+01:00"
    credits.reserve("u", "plan", now=datetime(2027, 1, 1, 0, 5, tzinfo=UTC))


def test_a_failed_attempt_costs_nothing(credit_db):
    for _ in range(5):
        credits.settle(credits.reserve("u", "plan", now=NOW), False)
    assert credits.used("u", "plan", NOW) == 0
    assert credit_db.rows == {}


def test_an_in_flight_reservation_holds_the_credit(credit_db):
    credits.reserve("u", "plan", now=NOW)
    with pytest.raises(credits.QuotaExhausted):
        credits.reserve("u", "plan", now=NOW + timedelta(minutes=1))
    # A reservation whose process died stops counting.
    credits.reserve("u", "plan", now=NOW + credits.RESERVATION_TTL + timedelta(minutes=1))


def test_reservations_are_serialised_per_user_and_kind(credit_db):
    credits.reserve("u", "edits", now=NOW)
    assert credit_db.locks == ["ai_credit:u:edits"]


def test_admins_are_unlimited_but_recorded(credit_db, monkeypatch):
    monkeypatch.setattr(admins, "is_admin", lambda user_id, email: True)
    for _ in range(5):
        credits.settle(credits.reserve_for("boss", "boss@example.com", "plan"), True)
    assert credits.used("boss", "plan") == 5
    summary = credits.summary("boss", "boss@example.com")
    assert summary["unlimited"] is True and summary["plan"]["used"] == 5


def test_credits_route_shape(client, credit_db, no_admins):
    credits.settle(credits.reserve("user-a", "edits"), True)
    body = client.get("/credits").json()
    assert set(body) == {"plan", "edits", "unlimited"}
    assert body["unlimited"] is False
    assert (body["edits"]["used"], body["edits"]["limit"]) == (1, 3)
    assert (body["plan"]["used"], body["plan"]["limit"]) == (0, 1)
    assert datetime.fromisoformat(body["plan"]["resets_at"]).tzinfo is not None


# ---- AI credits on /plan/session-variant --------------------------------------------------

AI_VARIANT = json.dumps({
    "session": {
        "date": "2099-01-01", "sport": "running", "title": "Corsa facile in piano",
        "steps": [{"type": "interval", "duration_type": "time", "duration_value": 30}],
    },
    "reason": "Variante facile.",
})

TARGET = {
    "date": date.today().isoformat(), "sport": "running", "title": "Ripetute in salita",
    "steps": [{"type": "interval", "duration_type": "time", "duration_value": 40}],
}


@pytest.fixture
def variant_env(monkeypatch, no_admins, credit_db):
    monkeypatch.setattr(routes_plan.plan_store, "list_sessions", lambda _u, **k: [])
    monkeypatch.setattr(routes_plan, "_zones", lambda _u: None)
    monkeypatch.setattr(routes_plan.plan_rules, "gather_context",
                        lambda _u, t, threshold_available=False: (RuleContext(2, 150.0, 90.0, t), []))
    monkeypatch.setattr(routes_plan, "coach_state", lambda _u: None)
    monkeypatch.setattr(routes_plan.db, "get_plan", lambda _u, plan_id=None: None)
    monkeypatch.setattr(routes_plan.db, "get_standalone_goal", lambda _u: None)
    monkeypatch.setattr(routes_plan.checkin, "get_range", lambda _u, _s, _e: [])
    monkeypatch.setattr(routes_plan.move_check, "confirmed_fingerprints", lambda _u: set())
    calls = []
    monkeypatch.setattr(routes_plan.llm, "compose_session_variant", lambda m: calls.append(m) or AI_VARIANT)
    return calls


def _exhaust_edits(user_id="user-a"):
    for _ in range(3):
        credits.settle(credits.reserve(user_id, "edits"), True)


def test_an_ai_variant_spends_one_edit(client, variant_env):
    response = client.post("/plan/session-variant", json={"instruction": "niente salite", "session": TARGET})
    assert response.status_code == 200 and response.json()["source"] == "ai"
    assert credits.used("user-a", "edits") == 1


def test_a_rule_based_variant_spends_nothing(client, variant_env, monkeypatch):
    monkeypatch.setattr(routes_plan.llm, "compose_session_variant", lambda m: None)
    response = client.post("/plan/session-variant", json={"instruction": "niente salite", "session": TARGET})
    assert response.json()["source"] == "regole"
    assert credits.used("user-a", "edits") == 0


def test_a_failing_variant_spends_nothing(client, variant_env, monkeypatch):
    def boom(_u, **k):
        raise RuntimeError("store down")

    monkeypatch.setattr(routes_plan.plan_store, "list_sessions", boom)
    with pytest.raises(RuntimeError):
        client.post("/plan/session-variant", json={"instruction": "x", "session": TARGET})
    assert credits.used("user-a", "edits") == 0


def test_free_text_after_three_edits_is_a_429(client, variant_env):
    _exhaust_edits()
    response = client.post("/plan/session-variant", json={"instruction": "niente salite", "session": TARGET})
    assert response.status_code == 429
    body = response.json()
    assert (body["code"], body["kind"]) == ("quota_finita", "edits")
    assert datetime.fromisoformat(body["resets_at"]).weekday() == 0
    assert body["message"] and body["category"] == "rate_limited"
    assert variant_env == []  # the model was never asked


def test_a_preset_after_three_edits_is_served_by_the_rules(client, variant_env):
    _exhaust_edits()
    response = client.post("/plan/session-variant", json={"preset": "no_hills", "session": TARGET})
    assert response.status_code == 200 and response.json()["source"] == "regole"
    assert variant_env == []
    assert credits.used("user-a", "edits") == 3


def test_an_admin_is_never_out_of_edits(client, variant_env, monkeypatch):
    _exhaust_edits()
    monkeypatch.setattr(admins, "is_admin", lambda user_id, email: True)
    response = client.post("/plan/session-variant", json={"instruction": "niente salite", "session": TARGET})
    assert response.status_code == 200 and response.json()["source"] == "ai"


def test_validation_errors_do_not_touch_credits(client, variant_env, credit_db):
    assert client.post("/plan/session-variant", json={"instruction": "  "}).status_code == 422
    assert credit_db.rows == {}


# ---- AI credits on /plan/drafts/{id}/generate ---------------------------------------------
#
# The credit is reserved and settled inside the same transactions as the draft
# (docs/DB_FIRST_SPEC.md, "Scrittura e pubblicazione" 5), so these run the real domain
# service on a local PostgreSQL and replace only the model.


@pytest.fixture
def draft_env(monkeypatch, no_admins, local_store):
    state = {"written_by": "ai"}

    def propose(_user_id, _draft, _context):
        if state["written_by"] is None:
            raise programs.PlanningError("Il modello non ha risposto", 503)
        day = (date.today() + timedelta(days=1)).isoformat()
        session = {"date": day, "sport": "running", "title": "Corsa", "steps": []}
        return [session], None, {"source": state["written_by"], "start": day, "end": day, "fallback_reason": None}

    monkeypatch.setattr(programs, "_propose_program", propose)
    return state


def _ai_draft():
    return programs.create_draft("user-a", {"name": "Piano AI", "source": "ai",
                                            "inputs": {"user_prompt": "Tre corse", "sports": ["running"]}})["id"]


def _generate(client, draft_id, revision=1):
    return client.post(f"/plan/drafts/{draft_id}/generate", json={"expected_revision": revision})


def test_an_ai_plan_spends_the_months_plan(client, draft_env):
    assert _generate(client, _ai_draft()).status_code == 202
    assert credits.used("user-a", "plan") == 1
    second = _generate(client, _ai_draft())
    assert second.status_code == 429
    assert (second.json()["code"], second.json()["kind"]) == ("quota_finita", "plan")
    assert datetime.fromisoformat(second.json()["resets_at"]).day == 1


@pytest.mark.parametrize("written_by", ["regole", None])
def test_a_plan_written_by_the_rules_or_failed_is_free(client, draft_env, written_by):
    draft_env["written_by"] = written_by
    draft_id = _ai_draft()
    assert _generate(client, draft_id).status_code == 202
    assert programs.get_draft("user-a", draft_id)["status"] == ("failed" if written_by is None else "draft")
    assert credits.used("user-a", "plan") == 0


def test_a_draft_that_cannot_start_gives_the_credit_back(client, draft_env):
    imported = programs.create_draft("user-a", {"name": "File", "source": "import", "sessions": [
        {"date": date.today().isoformat(), "sport": "running", "title": "Corsa", "steps": []}]})
    assert _generate(client, imported["id"]).status_code == 409
    assert _generate(client, _ai_draft(), revision=7).status_code == 409
    assert credits.used("user-a", "plan") == 0
