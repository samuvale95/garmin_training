"""Tests for single-session LLM/rule variants and moving past missed sessions."""

from __future__ import annotations

import json
from datetime import date, timedelta

from fastapi.testclient import TestClient

from training_plan import move_check, plan_generator, plan_rules, session_variant
from training_plan.api import routes_plan
from training_plan.api.auth import current_user_email, current_user_id
from training_plan.checkin import CheckIn
from training_plan.models import PaceTarget, RepeatBlock, Step, TrainingSession
from training_plan.plan_generator import PaceBand, PaceBands
from training_plan.plan_rules import RuleContext


TODAY = date(2026, 9, 28)  # Monday
PAST_DAY = TODAY - timedelta(days=2)  # Saturday before TODAY
TUE = TODAY + timedelta(days=1)
WED = TODAY + timedelta(days=2)
THU = TODAY + timedelta(days=3)


def _bands() -> PaceBands:
    return PaceBands(
        easy=PaceBand(faster=345, slower=375),
        threshold=PaceBand(faster=285, slower=305),
        fast=PaceBand(faster=255, slower=275),
    )


def _hill_session(day: date = TUE) -> TrainingSession:
    return TrainingSession(
        date=day,
        sport="running",
        title="Ripetute in salita 8x200m",
        description="Trova una salita al 6% e spingi forte con recupero in discesa.",
        steps=[
            Step("warmup", "time", 15, PaceTarget(375, 345)),
            RepeatBlock(
                reps=8,
                steps=[
                    Step("interval", "distance", 0.2, PaceTarget(275, 255), note="In salita"),
                    Step("recovery", "time", 2, PaceTarget(390, 360)),
                ],
            ),
            Step("cooldown", "time", 10, PaceTarget(375, 345)),
        ],
    )


def test_propose_variant_uses_ai_json_and_preserves_date():
    target = _hill_session()
    captured_messages = []

    def fake_compose(messages):
        captured_messages.extend(messages)
        return json.dumps({
            "session": {
                "date": "2099-01-01",  # model tried to alter date -> must be pinned back to target.date
                "sport": "running",
                "title": "Fartlek in piano 8x1'",
                "description": "Alterna 1 minuto veloce e 1 minuto lento su strada piana.",
                "steps": [
                    {"type": "warmup", "duration_type": "time", "duration_value": 15, "target_pace": "6:00"},
                    {
                        "repeat": 8,
                        "steps": [
                            {"type": "interval", "duration_type": "time", "duration_value": 1, "target_pace": "4:25"},
                            {"type": "recovery", "duration_type": "time", "duration_value": 1, "target_pace": "6:00"},
                        ],
                    },
                    {"type": "cooldown", "duration_type": "time", "duration_value": 10, "target_pace": "6:00"},
                ],
            },
            "reason": "Sostituisce le ripetute in salita con allunghi in piano a ritmo veloce.",
        })

    variant, reason, source = session_variant.propose_variant(
        target=target,
        instruction="oggi non ho salite vicino dammi una variante",
        bands=_bands(),
        recent_checkins=[CheckIn(TODAY, "stanco", "dura")],
        compose=fake_compose,
    )

    assert source == "ai"
    assert variant.date == TUE
    assert variant.title == "Fartlek in piano 8x1'"
    assert len(variant.steps) == 3
    assert isinstance(variant.steps[1], RepeatBlock) and variant.steps[1].reps == 8
    assert "salita" in reason.lower()
    assert len(captured_messages) == 2
    assert "oggi non ho salite vicino" in captured_messages[1]["content"]


def test_propose_variant_retries_once_on_bad_pace_then_succeeds():
    target = _hill_session()
    responses = iter([
        json.dumps({
            "session": {
                "date": TUE.isoformat(),
                "sport": "running",
                "title": "Troppo veloce",
                "steps": [
                    {"type": "interval", "duration_type": "time", "duration_value": 20, "target_pace": "2:30"},
                ],
            },
            "reason": "Ritmo impossibile",
        }),
        json.dumps({
            "session": {
                "date": TUE.isoformat(),
                "sport": "running",
                "title": "Corsa in piano 40'",
                "steps": [
                    {"type": "interval", "duration_type": "time", "duration_value": 40, "target_pace": "6:00"},
                ],
            },
            "reason": "Variante facile dentro le tue fasce.",
        }),
    ])

    variant, reason, source = session_variant.propose_variant(
        target=target,
        instruction="dammi una variante facile in piano",
        bands=_bands(),
        compose=lambda _m: next(responses),
    )

    assert source == "ai"
    assert variant.title == "Corsa in piano 40'"
    assert "fasce" in reason.lower()


def test_propose_variant_falls_back_for_free_text_and_presets():
    target = _hill_session()

    v_text, r_text, s_text = session_variant.propose_variant(
        target=target,
        instruction="oggi non ho salite vicino dammi una variante",
        bands=_bands(),
        compose=lambda _m: None,
    )
    assert s_text == "regole"
    assert v_text.date == TUE
    assert "piano" in v_text.title.lower()
    assert not plan_generator._check_paces(v_text, _bands())
    assert "piano" in r_text.lower()

    for preset_id in ("treadmill", "short_30m", "heavy_legs", "low_impact"):
        v, r, s = session_variant.propose_variant(
            target=target,
            instruction="",
            preset=preset_id,
            bands=_bands(),
            compose=lambda _m: None,
        )
        assert s == "regole"
        assert v.date == TUE
        assert len(v.steps) >= 1
        assert r

    # Indoor alternative with a hard run the next day avoids heavy leg strength
    hard_wed = _hill_session(WED)
    v_indoor, r_indoor, s_indoor = session_variant.propose_variant(
        target=target,
        instruction="piove forte, voglio un allenamento a corpo libero indoor",
        preset="indoor_alt",
        week_sessions=[hard_wed],
        bands=_bands(),
        compose=lambda _m: None,
    )
    assert s_indoor == "regole"
    assert v_indoor.sport == "strength_training"
    assert "gambe" in r_indoor.lower()


def test_generate_variant_checks_week_warnings():
    target = TrainingSession(
        date=TUE,
        sport="running",
        title="Corsa facile 40'",
        steps=[Step("interval", "time", 40, PaceTarget(375, 345))],
    )
    stored = [
        {
            "id": "s-tue",
            "date": TUE.isoformat(),
            "sport": "running",
            "title": "Corsa facile 40'",
            "steps": [{"type": "interval", "duration_type": "time", "duration_value": 40, "target_pace": {"slower_sec_per_km": 375, "faster_sec_per_km": 345}}],
        },
        {
            "id": "s-wed",
            "date": WED.isoformat(),
            "sport": "running",
            "title": "Ripetute Mercoledì",
            "steps": [
                {"type": "warmup", "duration_type": "time", "duration_value": 15, "target_pace": {"slower_sec_per_km": 375, "faster_sec_per_km": 345}},
                {"reps": 5, "steps": [
                    {"type": "interval", "duration_type": "time", "duration_value": 3, "target_pace": {"slower_sec_per_km": 290, "faster_sec_per_km": 270}},
                    {"type": "recovery", "duration_type": "time", "duration_value": 2},
                ]},
                {"type": "cooldown", "duration_type": "time", "duration_value": 10, "target_pace": {"slower_sec_per_km": 375, "faster_sec_per_km": 345}},
            ],
        },
    ]

    proposal = session_variant.generate_variant(
        target=target,
        session_id="s-tue",
        instruction="trasformala in ripetute veloci",
        stored=stored,
        days=[],
        checkins=[],
        context=RuleContext(1, 150.0, 90.0, TODAY),
        today=TODAY,
        bands=_bands(),
        compose=lambda _m: json.dumps({
            "session": {
                "date": TUE.isoformat(),
                "sport": "running",
                "title": "Ripetute Martedì",
                "steps": [
                    {"type": "warmup", "duration_type": "time", "duration_value": 10, "target_pace": "6:00"},
                    {"repeat": 5, "steps": [
                        {"type": "interval", "duration_type": "time", "duration_value": 3, "target_pace": "4:25"},
                        {"type": "recovery", "duration_type": "time", "duration_value": 2, "target_pace": "6:00"},
                    ]},
                    {"type": "cooldown", "duration_type": "time", "duration_value": 10, "target_pace": "6:00"},
                ],
            },
            "reason": "Seduta veloce.",
        }),
    )

    assert proposal.source == "ai"
    assert any(w.key == "hard_in_a_row" for w in proposal.warnings)


def test_move_check_handles_past_uncompleted_session_moved_to_future():
    stored = [
        {
            "id": "missed-sat",
            "date": PAST_DAY.isoformat(),
            "sport": "running",
            "title": "Fondo facile 45'",
            "description": None,
            "origin": "ai",
            "locked": False,
            "steps": [{"type": "interval", "duration_type": "time", "duration_value": 45}],
        },
    ]
    res = move_check.check_move(
        session_id="missed-sat",
        new_date=THU,
        stored=stored,
        days=[],
        checkins=[],
        context=RuleContext(2, 180.0, 90.0, TODAY),
        today=TODAY,
        from_date=PAST_DAY,
    )
    assert res.warnings == []


def test_session_variant_endpoint_and_not_plan_write(monkeypatch):
    import importlib
    app_mod = importlib.import_module("training_plan.api.app")
    # A variant is only a proposal. The push to Garmin is started by the domain service
    # after a committed write (docs/DB_FIRST_SPEC.md, "Scrittura e pubblicazione" 7),
    # so asking for a variant must never reach it.
    from training_plan import programs
    from training_plan.api.jobs import job_store

    pushes = []
    monkeypatch.setattr(programs, "calendar_changed", lambda *a: pushes.append(a))
    monkeypatch.setattr(job_store, "start", lambda *a, **k: pushes.append(a))

    app_mod.app.dependency_overrides[current_user_id] = lambda: "test-user"
    app_mod.app.dependency_overrides[current_user_email] = lambda: None
    try:
        monkeypatch.setattr(routes_plan.plan_store, "list_sessions", lambda _u, **k: [])
        monkeypatch.setattr(routes_plan, "_zones", lambda _u: None)
        monkeypatch.setattr(routes_plan.plan_rules, "gather_context", lambda _u, t, threshold_available=False: (RuleContext(2, 150.0, 90.0, t), []))
        monkeypatch.setattr(routes_plan, "coach_state", lambda _u: None)
        monkeypatch.setattr(routes_plan.db, "get_plan", lambda _u, plan_id=None: None)
        monkeypatch.setattr(routes_plan.db, "get_standalone_goal", lambda _u: None)
        monkeypatch.setattr(routes_plan.checkin, "get_range", lambda _u, _s, _e: [])
        monkeypatch.setattr(routes_plan.move_check, "confirmed_fingerprints", lambda _u: set())
        monkeypatch.setattr(routes_plan.llm, "compose_session_variant", lambda _m: None)
        # AI-edit credits (tested in test_account_profile.py): always available here.
        monkeypatch.setattr(routes_plan.credits, "reserve_for", lambda *_a: routes_plan.credits.Reservation(1, "edits"))
        monkeypatch.setattr(routes_plan.credits, "settle", lambda *_a: None)

        client = TestClient(app_mod.app)

        bad = client.post("/plan/session-variant", json={"instruction": "   "})
        assert bad.status_code == 422

        res = client.post(
            "/plan/session-variant",
            json={
                "instruction": "oggi non ho salite vicino dammi una variante",
                "session": {
                    "date": date.today().isoformat(),
                    "sport": "running",
                    "title": "Ripetute in salita",
                    "steps": [{"type": "interval", "duration_type": "time", "duration_value": 40}],
                },
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["source"] == "regole"
        assert body["session"]["title"]
        assert body["reason"]
        assert pushes == []
    finally:
        app_mod.app.dependency_overrides.clear()
