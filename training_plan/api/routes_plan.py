"""Plan parse/diff/sync endpoints -- thin adapters over `service.py` and `parser.py`.

No business logic lives here: every handler validates/shapes HTTP input, calls the
existing service-layer function on a thread (it's synchronous, blocking I/O), and
shapes the result back to JSON.
"""

from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import JSONResponse
from fastapi.concurrency import run_in_threadpool
from pydantic import model_validator

from .. import checkin, db, history, levels, move_check, plan_adaptation, plan_generator, plan_rules, plan_skeleton, plan_store, planning_basis, race_prediction, readiness, renewal, service, session_variant
from .. import credits, goal_fit, llm, programs
from ..garmin_sync import GarminRateLimitError, GarminSyncError
from ..parser import MAX_YAML_BYTES, TrainingPlanTooLarge, TrainingPlanValidationError, parse_plan_text, serialize_plan
from . import garmin_session, schemas
from .auth import current_user_email, current_user_id
from .cache import TTL_GOAL_FIT_NARRATIVE, cache
from .routes_coach import _zones, coach_state
from .jobs import SyncUnavailable, job_store, require_connection
from .routes_account import quota_response

logger = logging.getLogger(__name__)

router = APIRouter()


class SessionIn(schemas.TrainingSessionIn):
    @model_validator(mode="before")
    @classmethod
    def validate_shape(cls, raw):
        try:
            programs.validate_session_shape(raw)
        except programs.PlanningError as exc:
            raise ValueError(str(exc)) from exc
        return raw


class SessionPatch(schemas.SessionPatch):
    @model_validator(mode="before")
    @classmethod
    def validate_shape(cls, raw):
        return SessionIn.validate_shape(raw)


class SessionOut(schemas.TrainingSessionOut):
    origin: Literal["import", "mcp", "manual", "ai"] | None = None


class PlanOut(schemas.PlanOut):
    sessions: list[SessionOut]

    @classmethod
    def from_model(cls, plan, sessions):
        base = super().from_model(plan, [])
        return base.model_copy(update={"sessions": [SessionOut.model_validate(s) for s in sessions]})


class PlanResponse(schemas.PlanResponse):
    plan: PlanOut | None = None


def _planning_error(exc):
    return _error(exc.status, "validation_failed", str(exc),
                  [d.get("message", str(d)) if isinstance(d, dict) else str(d) for d in exc.details or []])


def _sync_error(exc):
    body = schemas.ErrorResponse(category=exc.category, message=str(exc),
                                 retry_after_seconds=exc.retry_after_seconds)
    return JSONResponse(status_code=exc.status, content=body.model_dump())


@router.get("/plan", response_model=PlanResponse)
async def get_plan(
    plan_id: str | None = None,
    only_active: bool = False,
    user_id: str = Depends(current_user_id),
) -> PlanResponse:
    def read() -> PlanResponse:
        plan = db.get_plan(user_id, plan_id=plan_id)
        if plan is None:
            if plan_id is not None:
                return _error(404, "not_found", "Programma non trovato")
            return PlanResponse(plan=None)
        sessions = plan_store.list_sessions(user_id, plan_id=plan_id, only_active=only_active)
        return PlanResponse(plan=PlanOut.from_model(plan, sessions))

    return await run_in_threadpool(read)


@router.get("/plan/list", response_model=schemas.PlanListResponse)
async def list_user_plans(user_id: str = Depends(current_user_id)) -> schemas.PlanListResponse:
    def read() -> schemas.PlanListResponse:
        plans = db.list_plans(user_id)
        all_sessions = plan_store.list_sessions(user_id)
        summaries = []
        for p in plans:
            count = sum(1 for s in all_sessions if s.get("plan_id", "default") == p.id)
            goal = schemas.stored_goal(p.goal)
            summaries.append(
                schemas.PlanSummaryOut(
                    id=p.id,
                    name=p.name,
                    sports=p.sports,
                    is_active=p.is_active,
                    sessions_count=count,
                    goal=schemas.RaceGoalOut.from_model(goal) if goal else None,
                    imported_at=p.imported_at,
                )
            )
        states = _renewal_states(user_id)
        for summary in summaries:
            if summary.id in states:
                summary.renewal = schemas.RenewalOut(**states[summary.id])
        active_ids = [p.id for p in plans if p.is_active]
        return schemas.PlanListResponse(plans=summaries, active_plan_ids=active_ids)

    return await run_in_threadpool(read)


@router.post("/plan/{plan_id}/toggle-active", response_model=PlanResponse)
async def toggle_plan_active(
    plan_id: str,
    payload: schemas.PlanToggleActiveRequest,
    user_id: str = Depends(current_user_id),
) -> PlanResponse:
    def run() -> PlanResponse:
        try:
            programs.toggle_program(user_id,plan_id,payload.is_active,payload.validation_token,payload.acknowledge_insufficient_data)
        except programs.PlanningError as exc:
            return _error(exc.status,"validation_failed",str(exc),[str(d) for d in (exc.details or [])])
        plan = db.get_plan(user_id, plan_id=plan_id)
        if not plan:
            raise HTTPException(status_code=404, detail=f"Piano {plan_id} non trovato")
        sessions = plan_store.list_sessions(user_id, plan_id=plan_id)
        return PlanResponse(plan=PlanOut.from_model(plan, sessions))

    return await run_in_threadpool(run)


@router.put("/plan", response_model=schemas.PlanOut)
async def save_plan(payload: dict | None = None, user_id: str = Depends(current_user_id)) -> schemas.PlanOut:
    """Old whole-plan writes are not safe with reviewable independent programs."""
    return _error(409,"validation_failed","Salvataggio precedente non supportato: usa Piano → Programmi per rivedere le modifiche e Piano → Obiettivi per il risultato desiderato.")


@router.delete("/plan", response_model=schemas.DeletePlanResponse)
async def delete_plan(user_id: str = Depends(current_user_id)) -> schemas.DeletePlanResponse:
    await run_in_threadpool(programs.delete_program, user_id)
    return schemas.DeletePlanResponse(ok=True)


@router.delete("/plan/{plan_id}", response_model=schemas.DeletePlanResponse)
async def delete_plan_by_id(plan_id: str, user_id: str = Depends(current_user_id)) -> schemas.DeletePlanResponse:
    try:
        await run_in_threadpool(programs.delete_program, user_id, plan_id)
    except programs.PlanningError as exc:
        return _planning_error(exc)
    return schemas.DeletePlanResponse(ok=True)


# ---- one session at a time ---------------------------------------------------------------------
#
# Every write here is the user's, so every write locks the session (see plan_store.py):
# whatever the AI does to the plan afterwards leaves it alone.


def _not_found(session_id: str) -> HTTPException:
    return HTTPException(status_code=404, detail=f"Seduta {session_id} non trovata")


@router.post("/plan/sessions", response_model=SessionOut)
async def create_session(payload: SessionIn, user_id: str = Depends(current_user_id)):
    try:
        return await run_in_threadpool(programs.create_session, user_id, payload.model_dump(mode="json"))
    except programs.PlanningError as exc:
        return _planning_error(exc)


@router.patch("/plan/sessions/{session_id}", response_model=SessionOut)
async def update_session(session_id: UUID, payload: SessionPatch, user_id: str = Depends(current_user_id)):
    try:
        return await run_in_threadpool(programs.update_session, user_id, str(session_id), payload.changes())
    except plan_store.SessionNotFound:
        raise _not_found(str(session_id))
    except programs.PlanningError as exc:
        return _planning_error(exc)


@router.post("/plan/sessions/{session_id}/toggle-short", response_model=SessionOut)
async def toggle_session_short_variant(session_id: UUID, user_id: str = Depends(current_user_id)):
    try:
        return await run_in_threadpool(programs.toggle_short_variant, user_id, str(session_id))
    except plan_store.SessionNotFound:
        raise _not_found(str(session_id))
    except programs.PlanningError as exc:
        return _planning_error(exc)


class DeleteSessionResponse(schemas.DeletePlanResponse):
    warning: str | None = None


@router.delete("/plan/sessions/{session_id}", response_model=DeleteSessionResponse, response_model_exclude_none=True)
async def delete_session(session_id: UUID, user_id: str = Depends(current_user_id)):
    from ..garmin_push import removal_verified

    def remove():
        verified = removal_verified(user_id, str(session_id), garmin_session.run)
        programs.delete_session(user_id, str(session_id))
        return verified

    try:
        verified = await run_in_threadpool(remove)
    except plan_store.SessionNotFound:
        raise _not_found(str(session_id))
    warning = None if verified else "Seduta eliminata in Passo. Controlla se il workout è ancora su Garmin."
    return DeleteSessionResponse(ok=True, warning=warning)


# ---- limits -------------------------------------------------------------------------------------


def _followed_sessions(user_id: str, target_id: str | None = None) -> list[dict]:
    """What the athlete is actually training: the sessions of the programs that are on. A
    switched-off program must not warn about, or shape, anything -- except that the
    session being looked at is found wherever it is."""
    followed = plan_store.list_sessions(user_id, only_active=True)
    if target_id is not None and all(s["id"] != target_id for s in followed):
        followed = [*followed, *(s for s in plan_store.list_sessions(user_id) if s["id"] == target_id)]
    return followed

# How far ahead "the stored plan" reaches when no sessions are sent: the AI plan's detailed
# window (2-3 weeks, see the brainstorming §0.4).
VALIDATE_DAYS_AHEAD = 21


@router.post("/plan/validate", response_model=schemas.ValidatePlanResponse)
async def validate_plan(
    payload: schemas.ValidatePlanRequest | None = None, user_id: str = Depends(current_user_id)
) -> schemas.ValidatePlanResponse:
    """The limits the given sessions -- or the stored plan's next three weeks -- break.

    For the generator to call before writing, and for looking at the rules against a real
    plan. Every violation carries the user's own numbers and the evidence behind it.
    """
    payload = payload or schemas.ValidatePlanRequest()

    def check() -> schemas.ValidatePlanResponse:
        today = date.today()
        end = today + timedelta(days=VALIDATE_DAYS_AHEAD)
        if payload.sessions:
            sessions = [s.to_model() for s in payload.sessions]
            ids = [str(s.id) if s.id else None for s in payload.sessions]
            window = (min(s.date for s in sessions), max(s.date for s in sessions))
        else:
            stored = [s for s in _followed_sessions(user_id) if today.isoformat() <= s["date"] <= end.isoformat()]
            sessions = [schemas.TrainingSessionIn.model_validate(s).to_model() for s in stored]
            ids = [s["id"] for s in stored]
            window = (today, end)

        context = plan_rules.build_context(user_id, today, threshold_available=_zones(user_id) is not None)
        violations = plan_rules.validate(
            sessions, context, ids=ids, start=window[0], end=window[1], only_move_warnings=payload.only_move_warnings
        )
        return schemas.ValidatePlanResponse(
            context=schemas.RuleContextOut(
                effective_level=context.effective_level,
                recent_weekly_minutes=context.recent_weekly_minutes,
                recent_longest_run=context.recent_longest_run,
            ),
            violations=[schemas.ViolationOut(**vars(v)) for v in violations],
        )

    return await run_in_threadpool(check)


# ---- move warnings ------------------------------------------------------------------------------


@router.post("/plan/move-check", response_model=schemas.MoveCheckResponse)
async def check_move(payload: schemas.MoveCheckRequest, user_id: str = Depends(current_user_id)) -> schemas.MoveCheckResponse:
    """What moving a session to a day would make risky (see `move_check.py`). Called after
    the move is shown, so it never delays it; a few database reads, no Garmin call."""

    def run() -> schemas.MoveCheckResponse:
        today = date.today()
        # The threshold read is cached (see `_zones`): a drag and drop costs a few
        # database reads, not a Garmin round-trip.
        context, days = plan_rules.gather_context(user_id, today, threshold_available=_zones(user_id) is not None)
        result = move_check.check_move(
            session_id=str(payload.session_id),
            new_date=payload.date,
            stored=_followed_sessions(user_id, str(payload.session_id)),
            days=days,
            checkins=checkin.get_range(user_id, payload.date - timedelta(days=move_check.PAIN_DAYS), payload.date),
            context=context,
            today=today,
            confirmed=move_check.confirmed_fingerprints(user_id),
            from_date=payload.from_date,
        )
        return schemas.MoveCheckResponse(
            warnings=[
                schemas.MoveWarningOut(
                    key=w.key, message=w.message, evidence=w.evidence, dates=w.dates, fingerprint=w.fingerprint
                )
                for w in result.warnings
            ],
            adapted=schemas.TrainingSessionOut.from_model(result.adapted) if result.adapted else None,
        )

    return await run_in_threadpool(run)


@router.post("/plan/check-session", response_model=schemas.MoveCheckResponse)
async def check_session_schedule(
    payload: schemas.CheckSessionRequest, user_id: str = Depends(current_user_id)
) -> schemas.MoveCheckResponse:
    """Evaluate whether candidate or edited session creates risks or rule violations."""

    def run() -> schemas.MoveCheckResponse:
        today = date.today()
        context, days = plan_rules.gather_context(user_id, today, threshold_available=_zones(user_id) is not None)
        candidate = plan_generator.session_from_dict({
            "date": payload.date.isoformat(),
            "sport": payload.sport,
            "title": payload.title or "Allenamento",
            "steps": payload.steps,
            "priority": payload.priority,
        })
        warnings = move_check.check_candidate_session(
            candidate=candidate,
            session_id=str(payload.session_id) if payload.session_id else None,
            stored=_followed_sessions(user_id),
            days=days,
            checkins=checkin.get_range(user_id, payload.date - timedelta(days=move_check.PAIN_DAYS), payload.date),
            context=context,
            today=today,
            confirmed=move_check.confirmed_fingerprints(user_id),
        )
        return schemas.MoveCheckResponse(
            warnings=[
                schemas.MoveWarningOut(
                    key=w.key, message=w.message, evidence=w.evidence, dates=w.dates, fingerprint=w.fingerprint
                )
                for w in warnings
            ],
            adapted=None,
        )

    return await run_in_threadpool(run)


@router.post("/plan/move-decisions", response_model=schemas.DeletePlanResponse)
async def record_move_decision(
    payload: schemas.MoveDecisionRequest, user_id: str = Depends(current_user_id)
) -> schemas.DeletePlanResponse:
    await run_in_threadpool(
        move_check.record_decision,
        user_id,
        str(payload.session_id),
        payload.date,
        payload.choice,
        [w.model_dump(mode="json") for w in payload.warnings],
    )
    return schemas.DeletePlanResponse(ok=True)


@router.post(
    "/plan/session-variant",
    response_model=schemas.SessionVariantResponse,
    responses={429: {"model": schemas.QuotaErrorResponse}},
)
async def create_session_variant(
    payload: schemas.SessionVariantRequest,
    user_id: str = Depends(current_user_id),
    email: str | None = Depends(current_user_email),
) -> schemas.SessionVariantResponse | JSONResponse:
    """Propose an alternative version of one session using the LLM with week context.

    AI edits allowance (`credits.py`, 3 per ISO week): a credit is reserved before the
    model is asked and spent only when the model's variant is the one returned. Once the
    week's credits are gone, a preset (it has a scripted, rule-based version) is still
    served by the rules without asking the model; a free-text request answers 429."""
    has_preset = bool(payload.preset and payload.preset in session_variant.VARIANT_PRESETS)
    if payload.preset and not has_preset:
        return _error(422, "validation_failed", f"Preset '{payload.preset}' non riconosciuto.")
    if not payload.instruction.strip() and not has_preset:
        return _error(422, "validation_failed", "Scrivi cosa vuoi cambiare oppure scegli un'opzione rapida.")
    if payload.session_id is None and payload.session is None:
        return _error(422, "validation_failed", "Specifica la seduta da adattare.")

    reservation: credits.Reservation | None = None
    try:
        reservation = await run_in_threadpool(credits.reserve_for, user_id, email, "edits")
    except credits.QuotaExhausted as exc:
        if not has_preset:
            return quota_response(exc)
    compose = llm.compose_session_variant if reservation is not None else (lambda _messages: None)

    def run() -> schemas.SessionVariantResponse:
        today = date.today()
        sid = str(payload.session_id) if payload.session_id else None
        stored = _followed_sessions(user_id, sid)
        raw_session = next((s for s in stored if s["id"] == sid), None) if sid else None
        if sid and raw_session is None and payload.session is None:
            raise _not_found(sid)

        if payload.session is not None:
            target = payload.session.to_model()
        else:
            assert raw_session is not None
            target = plan_generator.session_from_dict(raw_session)

        zones = None
        try:
            zones = _zones(user_id)
        except Exception:  # noqa: BLE001
            zones = None
        context, days = plan_rules.gather_context(user_id, today, threshold_available=zones is not None)

        bands = None
        try:
            state = coach_state(user_id)
            if state and state[1]:
                bands = plan_generator.pace_bands(state[1].profile)
        except Exception:  # noqa: BLE001
            bands = None

        plan_id = raw_session.get("plan_id") if raw_session else None
        plan = (db.get_plan(user_id, plan_id=plan_id) if plan_id else None) or db.get_plan(user_id)
        raw_goal = plan.goal if plan and plan.goal else db.get_standalone_goal(user_id)
        goal = schemas.stored_goal(raw_goal)

        recent_checkins = checkin.get_range(
            user_id, target.date - timedelta(days=move_check.PAIN_DAYS), max(today, target.date)
        )

        proposal = session_variant.generate_variant(
            target=target,
            session_id=sid if raw_session is not None else None,
            instruction=payload.instruction,
            preset=payload.preset,
            stored=stored,
            days=days,
            checkins=recent_checkins,
            context=context,
            today=today,
            goal=goal,
            bands=bands,
            confirmed=move_check.confirmed_fingerprints(user_id),
            compose=compose,
        )
        return schemas.SessionVariantResponse(
            session=schemas.TrainingSessionOut.from_model(proposal.session),
            reason=proposal.reason,
            source=proposal.source,
            warnings=[
                schemas.MoveWarningOut(
                    key=w.key, message=w.message, evidence=w.evidence, dates=w.dates, fingerprint=w.fingerprint
                )
                for w in proposal.warnings
            ],
        )

    if reservation is None:
        return await run_in_threadpool(run)
    written_by = None
    try:
        response = await run_in_threadpool(run)
        written_by = response.source
        return response
    finally:
        await run_in_threadpool(credits.settle, reservation, written_by == session_variant.SOURCE_AI)


# ---- adaptation ---------------------------------------------------------------------------------


def _readiness_state(user_id: str, today: date) -> str | None:
    """Today's verdict state, from the cached body snapshot; None when unavailable."""
    from .routes_body import _body_snapshot, _reported_signals

    try:
        session = next(
            (s for s in plan_store.list_sessions(user_id, only_active=True) if s["date"] == today.isoformat()), None
        )
        verdict = readiness.assess_day(
            _body_snapshot(user_id),
            plan_generator.session_from_dict(session) if session else None,
            today=today,
            reported=_reported_signals(user_id, today),
        )
        return verdict.state
    except Exception:  # noqa: BLE001 - no readiness is one event fewer, not an error
        return None


def _adaptation_response(row: dict | None, notice: str | None = None) -> schemas.AdaptationResponse:
    return schemas.AdaptationResponse(adaptation=schemas.AdaptationOut.from_row(row) if row else None, notice=notice)


def _renewal_notice(user_id: str) -> str | None:
    states = _renewal_states(user_id)
    return " ".join(s["message"] for s in states.values() if s["message"]) or None


@router.post("/plan/adaptation/check", response_model=schemas.AdaptationResponse)
async def check_adaptation(user_id: str = Depends(current_user_id)) -> schemas.AdaptationResponse | JSONResponse:
    """Look at what happened and adapt the plan (see `plan_adaptation.py`): applied in
    `automatico`, stored as a proposal in `proposta`. Nothing new, nothing returned. A
    replan waits on the model like a generation does, and shares its lock."""

    def run() -> schemas.AdaptationResponse | JSONResponse:
        today = date.today()
        try:
            # Opening the app is one of the two moments the next weeks are written.
            renewed = renewal.renew_user(user_id)
        except Exception:
            logger.warning("Rinnovo non riuscito all'apertura", exc_info=True)
            renewed = []
        zones = _zones(user_id)
        context, days = plan_rules.gather_context(user_id, today, threshold_available=zones is not None)
        stored_mode = history.load_profile(user_id)["adaptation_mode"]
        mode = stored_mode or levels.default_adaptation_mode(context.effective_level)

        def replan(plan_id: str):
            state = coach_state(user_id)
            constraints = programs.get_constraints(user_id)
            # A program the AI carries on is rewritten from what its renewal reads; an
            # imported one is adapted as before.
            basis = planning_basis.load(user_id, today) if renewal.get(user_id, plan_id) else None
            return plan_generator.generate(
                user_id,
                today,
                profile=state[1].profile if state and state[1] else None,
                threshold_available=zones is not None,
                write=False,
                hold_lock=False,
                plan_id=plan_id,
                constraints=constraints,
                basis=basis,
                horizon_weeks=renewal.FITNESS_HORIZON_WEEKS,
                end_limit=renewal.covered_until(user_id, plan_id),
                # The sessions the replan leaves where they are still fill their days.
                busy_sessions=[
                    s for s in plan_store.list_sessions(user_id, plan_id=plan_id)
                    if not s["locked"] and s["sport"] not in plan_adaptation.REPLANNED_SPORTS
                ],
            )

        try:
            with plan_generator.one_at_a_time(user_id):
                row = plan_adaptation.run_check(
                    user_id,
                    today,
                    days=days,
                    checkins=checkin.get_range(user_id, today - timedelta(days=1), today),
                    readiness_state=_readiness_state(user_id, today),
                    threshold_now=zones.threshold_hr if zones else None,
                    mode=mode,
                    replan=replan,
                )
        except plan_generator.GenerationInProgress:
            return _error(409, "validation_failed", "Sto già lavorando sul piano: riprova fra poco.")
        except plan_generator.GenerationFailed as exc:
            return _error(422, "validation_failed", "Non riesco ad adattare il piano dentro i limiti.", exc.errors)
        # What the renewal wrote or asks must reach the screen too, or it keeps the old plan.
        if row is None and any(outcome.kind in ("applied", "proposed", "waiting") for outcome in renewed):
            row = plan_adaptation.current(user_id, today)
        return _adaptation_response(row, _renewal_notice(user_id))

    return await run_in_threadpool(run)


@router.get("/plan/adaptation", response_model=schemas.AdaptationResponse)
async def get_adaptation(user_id: str = Depends(current_user_id)) -> schemas.AdaptationResponse:
    row = await run_in_threadpool(plan_adaptation.current, user_id, date.today())
    return _adaptation_response(row, await run_in_threadpool(_renewal_notice, user_id))


@router.post("/plan/adaptation/{adaptation_id}/{action}", response_model=schemas.AdaptationResponse)
async def answer_adaptation(
    adaptation_id: UUID,
    action: str,
    background_tasks: BackgroundTasks,
    user_id: str = Depends(current_user_id),
) -> schemas.AdaptationResponse | JSONResponse:
    def run() -> schemas.AdaptationResponse | JSONResponse:
        try:
            if action == "accept":
                row = plan_adaptation.accept(user_id, str(adaptation_id))
            elif action == "reject":
                row = plan_adaptation.reject(user_id, str(adaptation_id))
            elif action == "undo":
                row = plan_adaptation.undo(user_id, str(adaptation_id), date.today())
            else:
                return _error(404, "validation_failed", f"Azione {action} sconosciuta.")
        except plan_adaptation.AdaptationNotFound:
            return _error(404, "validation_failed", "Adattamento non trovato.")
        except plan_adaptation.AdaptationNotPending:
            return _error(409, "validation_failed", "Questo adattamento è già stato gestito.")
        return _adaptation_response(row)

    result = await run_in_threadpool(run)

    # Garmin follows on its own: this route is a plan write, so `garmin_push` reconciles
    # the calendar after it (app.py's middleware). The block that used to sit here
    # uploaded every session of the next 14 days without removing what was already
    # scheduled, so each accepted or undone adaptation duplicated two weeks of workouts.

    return result


# ---- generation ---------------------------------------------------------------------------------


def _error(status: int, category: str, message: str, details: list[str] | None = None) -> JSONResponse:
    """The app's error shape (`schemas.ErrorResponse`), which the web client reads."""
    return JSONResponse(
        status_code=status,
        content=schemas.ErrorResponse(category=category, message=message, details=details or []).model_dump(),
    )


@router.post("/plan/generate", response_model=schemas.GeneratePlanResponse)
async def generate_plan(
    payload: dict | None = None, user_id: str = Depends(current_user_id)
) -> schemas.GeneratePlanResponse | JSONResponse:
    """Write the next weeks: the model composes inside the code's limits, the code checks,
    and sessions edited by hand stay (see `plan_generator.py`). Blocks until done --
    usually one model call, bounded at a few."""
    return _error(409,"validation_failed","Generazione da rivedere: crea una bozza in Piano → Programmi prima di attivare.")

@router.get("/plan/skeleton", response_model=schemas.SkeletonResponse)
async def get_skeleton(plan_id: str = "default", user_id: str = Depends(current_user_id)) -> schemas.SkeletonResponse:
    import inspect

    sig_skel = inspect.signature(db.get_skeleton)
    skel_kw = {"plan_id": plan_id} if "plan_id" in sig_skel.parameters and plan_id != "default" else {}
    stored = await run_in_threadpool(db.get_skeleton, user_id, **skel_kw)
    if not stored:
        return schemas.SkeletonResponse(weeks=None)
    state = (await run_in_threadpool(_renewal_states, user_id)).get(plan_id)
    race = plan_generator.goal_from_dict((stored.get("inputs") or {}).get("goal"))
    return schemas.SkeletonResponse(
        weeks=[schemas.SkeletonWeekOut(**week, phase_label=plan_skeleton.PHASE_LABELS.get(week["phase"]))
               for week in stored["weeks"]],
        race_date=race.race_date if race else None,
        detailed_until=state["detailed_until"] if state else None,
        renewal=schemas.RenewalOut(**state) if state else None,
    )


@router.post("/plan/path-preview", response_model=schemas.PathPreviewResponse)
async def preview_path(payload: schemas.PathPreviewRequest, user_id: str = Depends(current_user_id)
                       ) -> schemas.PathPreviewResponse | JSONResponse:
    """The path and first week a program would have, from the rules alone: nothing is
    written and no credit is used."""

    def run() -> schemas.PathPreviewResponse | JSONResponse:
        try:
            return schemas.PathPreviewResponse(**renewal.preview(user_id, payload.model_dump()))
        except programs.PlanningError as exc:
            return _error(422, "validation_failed", str(exc))

    return await run_in_threadpool(run)


def _renewal_states(user_id: str) -> dict[str, dict]:
    """Never a reason to fail the screen that only reads the plan."""
    try:
        return renewal.status(user_id)
    except Exception:
        logger.warning("Stato del rinnovo non leggibile", exc_info=True)
        return {}


@router.get("/plan/export")
async def export_plan(
    enriched: bool = False,
    plan_id: str | None = None,
    user_id: str = Depends(current_user_id),
) -> Response:
    """The plan as YAML: either enriched with history, athlete context and actual metrics (enriched=true),
    or pure structural YAML."""

    def build() -> str:
        plan = db.get_plan(user_id, plan_id=plan_id)
        if plan is None and plan_id is not None:
            raise programs.PlanningError("Programma non trovato", 404)
        if enriched:
            from ..plan_export import build_enriched_plan_dict, serialize_enriched_plan_yaml

            return serialize_enriched_plan_yaml(build_enriched_plan_dict(user_id, plan_id=plan_id))
        stored = plan_store.list_sessions(user_id, plan_id=plan_id)
        sessions = [schemas.TrainingSessionIn.model_validate(s).to_model() for s in stored]
        goal = schemas.stored_goal(plan.goal) if plan else None
        # A comment, so that re-importing the file does not carry the notice into the plan.
        notice = "".join(f"# {s['date']}: fasi non leggibili, non incluse (gli originali sono nell'esportazione account).\n"
                         for s in stored if s.get("warning"))
        return notice + serialize_plan(sessions, goal)

    try:
        text = await run_in_threadpool(build)
    except programs.PlanningError as exc:
        return _planning_error(exc)
    except Exception:
        logger.exception("Esportazione piano fallita")
        return _error(503, "integration_unavailable", "Esportazione piano non disponibile")
    filename = "piano-passo-arricchito.yaml" if enriched else "piano-passo.yaml"
    return Response(
        content=text,
        media_type="text/yaml; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/goal", response_model=schemas.GoalResponse)
async def get_goal(user_id: str = Depends(current_user_id)) -> schemas.GoalResponse:
    """The race set before any plan exists to hold it -- a live Garmin-calendar-only
    account's only place to keep one. Once a plan is imported its own `goal` (returned
    by `/plan`, not here) takes over; `save_plan` adopts whatever is stored here into
    that first plan, so this is never the answer for a user who has one."""
    raw = await run_in_threadpool(db.get_standalone_goal, user_id)
    goal = schemas.stored_goal(raw)
    return schemas.GoalResponse(goal=schemas.RaceGoalOut.from_model(goal) if goal else None)


@router.put("/goal", response_model=schemas.GoalResponse)
async def set_goal(payload: schemas.SetGoalRequest, user_id: str = Depends(current_user_id)) -> schemas.GoalResponse:
    return _error(409,"validation_failed","Modifica gli obiettivi in Piano → Obiettivi per conservare versioni e valutazioni.")


@router.post("/plan/parse", response_model=schemas.ParsePlanResponse)
async def parse_plan(file: UploadFile | None = File(None), yaml_text: str | None = Form(None),
                     user_id: str = Depends(current_user_id)) -> schemas.ParsePlanResponse:
    try:
        if file is not None:
            data = await file.read(MAX_YAML_BYTES + 1)
            if len(data) > MAX_YAML_BYTES:
                raise TrainingPlanTooLarge(["File troppo grande (massimo 2 MB)"])
            yaml_text = data.decode("utf-8")
        if yaml_text is None:
            raise TrainingPlanValidationError(["Invia un file o testo YAML"])
        saved = programs.saved_sessions(user_id)  # reads the calendar only if a limit is broken
        parsed = await run_in_threadpool(parse_plan_text, yaml_text, programs.reads_back(saved))
        await run_in_threadpool(programs.validate_sessions,
                                [plan_generator.session_to_dict(session) for session in parsed.sessions], saved=saved)
    except UnicodeError:
        return _error(422, "validation_failed", "Il file deve essere codificato in UTF-8")
    except TrainingPlanTooLarge as exc:
        return _error(413, "validation_failed", exc.errors[0])
    except TrainingPlanValidationError as exc:
        return _error(422, "validation_failed", "Controlla il file YAML", exc.errors)
    except programs.PlanningError as exc:
        return _planning_error(exc)

    return schemas.ParsePlanResponse(
        sessions=[schemas.TrainingSessionOut.from_model(s) for s in parsed.sessions],
        goal=schemas.RaceGoalOut.from_model(parsed.goal) if parsed.goal else None,
    )


@router.post("/plan/goal-fit", response_model=schemas.GoalFitResponse)
async def plan_goal_fit(
    payload: schemas.GoalFitRequest, user_id: str = Depends(current_user_id)
) -> schemas.GoalFitResponse:
    """Read the sessions already in the plan against the race just named.

    Pure arithmetic over what the client sent -- no Garmin, no database, nothing cached:
    the answer depends only on the request, and the request changes every time the plan
    does.
    """
    fit = await run_in_threadpool(
        goal_fit.assess_plan_fit,
        [s.to_model() for s in payload.sessions],
        payload.goal.to_model(),
        payload.date,
    )
    return schemas.GoalFitResponse.from_model(fit)


@router.post("/plan/goal-fit/narrative", response_model=schemas.NarrativeResponse)
async def plan_goal_fit_narrative(
    payload: schemas.GoalFitRequest, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.NarrativeResponse:
    """The same reading, phrased. Cached on the conclusion it describes, so the model is
    asked once per plan-and-race rather than once per screen open."""
    goal = payload.goal.to_model()
    sessions = [s.to_model() for s in payload.sessions]
    fit = await run_in_threadpool(goal_fit.assess_plan_fit, sessions, goal, payload.date)

    def compute() -> schemas.NarrativeResponse:
        text = llm.write_goal_fit_narrative(goal_fit.fit_facts(fit, goal))
        if text:
            return schemas.NarrativeResponse(text=text, source="model")
        return schemas.NarrativeResponse(text=fit.headline, source="template")

    key = (
        fit.race_date,
        fit.alignment,
        fit.sessions_ahead,
        tuple(observation.key for observation in fit.observations),
    )
    return await run_in_threadpool(
        lambda: cache.get_or_call("plan:goal-fit-narrative", user_id, key, TTL_GOAL_FIT_NARRATIVE, compute, refresh=refresh)
    )


def _goal_prediction(user_id: str, payload: schemas.GoalFitRequest) -> race_prediction.RacePredictionResult:
    """Goal confidence from what is stored: 60 days of activities and of wellness rows
    (readiness trend, VO2max). Garmin is asked for VO2max only when the stored days carry
    none -- one less live call on a screen that opens often."""
    today = payload.date or date.today()
    start = today - timedelta(days=60)
    acts = history.activities_between(user_id, start, today)
    try:
        wellness = history.wellness_between(user_id, start, today)
    except Exception:  # noqa: BLE001 - no readiness trend narrows the risk, never breaks it
        logger.warning("wellness history unavailable for the goal prediction", exc_info=True)
        wellness = []

    vo2max = next((float(row["vo2max"]) for row in reversed(wellness) if row.get("vo2max")), None)
    if vo2max is None:
        try:
            status_dict = garmin_session.run(user_id, lambda sync: sync.training_status())
            if isinstance(status_dict, dict):
                value = status_dict.get("vo2MaxPreciseValue") or status_dict.get("vo2MaxValue")
                vo2max = float(value) if value else None
        except Exception:  # noqa: BLE001 - without VO2max the prediction just loses its cross-check
            vo2max = None

    aerobic_thr_hr = None
    try:
        zones = _zones(user_id)
        if zones:
            aerobic_thr_hr = zones.aerobic_hr
    except Exception:  # noqa: BLE001
        pass

    return race_prediction.assess_race_prediction(
        activities=acts,
        goal=payload.goal.to_model(),
        planned_sessions=[s.to_model() for s in payload.sessions],
        today=today,
        vo2max=vo2max,
        aerobic_threshold_hr=aerobic_thr_hr,
        wellness=wellness,
    )


@router.post("/plan/goal-prediction", response_model=schemas.RacePredictionResponse)
async def plan_goal_prediction(
    payload: schemas.GoalFitRequest,
    user_id: str = Depends(current_user_id),
) -> schemas.RacePredictionResponse:
    """Goal confidence: a band (avanti / in linea / ambizioso / fuori portata) and its
    three inputs -- predicted time, adherence, risk -- each shown on its own. All of it
    arithmetic in `race_prediction`; the sentence is at `/plan/goal-prediction/narrative`."""
    res = await run_in_threadpool(_goal_prediction, user_id, payload)
    return schemas.RacePredictionResponse.from_model(res)


@router.post("/plan/goal-prediction/narrative", response_model=schemas.NarrativeResponse)
async def plan_goal_prediction_narrative(
    payload: schemas.GoalFitRequest, refresh: bool = False, user_id: str = Depends(current_user_id)
) -> schemas.NarrativeResponse:
    """The same assessment, phrased -- falling back to its templated summary. Cached on
    the conclusion, so the model is asked again only when the band, the prediction (to
    the minute), the adherence or the risk moves."""
    goal = payload.goal.to_model()
    res = await run_in_threadpool(_goal_prediction, user_id, payload)

    def compute() -> schemas.NarrativeResponse:
        text = llm.write_goal_narrative(race_prediction.prediction_facts(res, goal))
        if text:
            return schemas.NarrativeResponse(text=text, source="model")
        return schemas.NarrativeResponse(text=res.summary, source="template")

    key = (
        goal.race_date,
        goal.target_time_seconds,
        res.status,
        res.band,
        res.band_lowered,
        (res.predicted_time_seconds or 0) // 60,
        res.adherence.sessions_done,
        res.adherence.sessions_planned,
        res.risk.level,
        res.weeks_left,
    )
    return await run_in_threadpool(
        lambda: cache.get_or_call("plan:goal-prediction-narrative", user_id, key, TTL_GOAL_FIT_NARRATIVE, compute, refresh=refresh)
    )


@router.post("/plan/diff", response_model=schemas.DiffResponse)
async def diff_plan(payload: schemas.DiffRequest | None = None, refresh: bool = False,
                    user_id: str = Depends(current_user_id)) -> schemas.DiffResponse:
    def read():
        require_connection(user_id)
        checked = payload.check_content if payload else False
        return garmin_session.run(
            user_id, lambda sync: service.preview_database_sync(user_id, sync, check_content=checked)
        )

    try:
        diff = await run_in_threadpool(read)
    except SyncUnavailable as exc:
        return _sync_error(exc)
    except GarminRateLimitError as exc:
        return _sync_error(SyncUnavailable(429, "rate_limited", "Garmin ha chiesto di riprovare più tardi",
                                           exc.retry_after_seconds))
    except garmin_session.GarminReconnectRequired:
        return _error(409, "auth_failed", "Ricollega Garmin nelle impostazioni")
    except GarminSyncError:
        return _error(503, "integration_unavailable", "Calendario Garmin non disponibile")
    except Exception:
        logger.exception("Anteprima Garmin fallita")
        return _error(503, "integration_unavailable", "Calendario Garmin non disponibile")
    result = schemas.DiffResponse.from_model(diff)
    result.to_remove = [schemas.ScheduledWorkoutOut.from_model(workout) for workout in diff.to_remove]
    return result


@router.post("/plan/sync", response_model=schemas.StartSyncResponse)
async def start_sync(payload: schemas.StartSyncRequest | None = None, user_id: str = Depends(current_user_id)):
    try:
        job_id = await run_in_threadpool(job_store.start, user_id)
    except SyncUnavailable as exc:
        return _sync_error(exc)
    return schemas.StartSyncResponse(job_id=job_id)


@router.get("/plan/sync/{job_id}", response_model=schemas.SyncJobStatus)
async def get_sync_status(job_id: str, user_id: str = Depends(current_user_id)) -> schemas.SyncJobStatus:
    job = job_store.get(user_id, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown job id")
    return schemas.SyncJobStatus(
        job_id=job.job_id,
        total=job.total,
        completed=job.completed,
        status=job.status,
        cancel_requested=job.cancel_requested,
        items=[
            schemas.SyncItemResult(
                date=item.date,
                sport=item.sport,
                title=item.title,
                kind=item.kind,
                status=item.status,
                error=item.error,
            )
            for item in job.items
        ],
        failure=job.failure,
        failure_category=job.failure_category,
    )


@router.post("/plan/sync/{job_id}/cancel", response_model=schemas.CancelSyncResponse)
async def cancel_sync(job_id: str, user_id: str = Depends(current_user_id)) -> schemas.CancelSyncResponse:
    if not job_store.request_cancel(user_id, job_id):
        raise HTTPException(status_code=404, detail="Unknown job id")
    return schemas.CancelSyncResponse(ok=True)
