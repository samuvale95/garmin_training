"""Pydantic request/response shapes for the FastAPI adapter.

These mirror the existing dataclasses in `training_plan.models`/`garmin_sync` field
for field. Nothing here changes what those dataclasses mean; this module only exists
so FastAPI can validate/serialize JSON at the HTTP boundary.
"""

from __future__ import annotations

import base64
import logging
from datetime import date as date_type
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from .. import (
    aerobic_efficiency,
    body_insights,
    correlations,
    db,
    fitness_fatigue,
    garmin_sync,
    goal_fit,
    intensity,
    levels,
    models,
    nutrition,
    paces,
    prescription,
    race_prediction,
    readiness,
    technique,
    workout_analysis,
    zone_recalibration,
)

logger = logging.getLogger(__name__)


def _public_garmin_error(value: str | None) -> str | None:
    """A failed write carries the provider's own text: it goes to the log, not to the client."""
    if value is None:
        return None
    logger.warning("Operazione Garmin non riuscita: %s", value[:300])
    return "Garmin non ha confermato l'operazione. Riprova."


# ---- plan / steps--------------------------------------------------------------------------


class PaceTargetOut(BaseModel):
    slower_sec_per_km: int
    faster_sec_per_km: int

    @classmethod
    def from_model(cls, target: models.PaceTarget | None) -> "PaceTargetOut | None":
        return None if target is None else cls(
            slower_sec_per_km=target.slower_sec_per_km, faster_sec_per_km=target.faster_sec_per_km
        )


class PaceTargetIn(BaseModel):
    slower_sec_per_km: int
    faster_sec_per_km: int

    def to_model(self) -> models.PaceTarget:
        return models.PaceTarget(
            slower_sec_per_km=self.slower_sec_per_km, faster_sec_per_km=self.faster_sec_per_km
        )


class TargetRangeModel(BaseModel):
    low: float
    high: float

    def to_model(self) -> models.TargetRange:
        return models.TargetRange(low=self.low, high=self.high)

    @classmethod
    def from_model(cls, band: models.TargetRange | None) -> "TargetRangeModel | None":
        return cls(low=band.low, high=band.high) if band else None


class StepIn(BaseModel):
    type: str
    duration_type: str
    duration_value: float
    target_pace: PaceTargetIn | None = None
    note: str | None = None
    exercise: str | None = None
    target_power: TargetRangeModel | None = None
    target_hr: TargetRangeModel | None = None
    target_cadence: TargetRangeModel | None = None
    stroke: str | None = None
    equipment: str | None = None

    def to_model(self) -> models.Step:
        return models.Step(
            type=self.type,
            duration_type=self.duration_type,
            duration_value=self.duration_value,
            target_pace=self.target_pace.to_model() if self.target_pace else None,
            note=self.note,
            exercise=self.exercise,
            target_power=self.target_power.to_model() if self.target_power else None,
            target_hr=self.target_hr.to_model() if self.target_hr else None,
            target_cadence=self.target_cadence.to_model() if self.target_cadence else None,
            stroke=self.stroke if self.stroke in models.SWIM_STROKES else None,
            equipment=self.equipment if self.equipment in models.SWIM_EQUIPMENT else None,
        )


class StepOut(BaseModel):
    type: str
    duration_type: str
    duration_value: float
    target_pace: PaceTargetOut | None = None
    note: str | None = None
    exercise: str | None = None
    target_power: TargetRangeModel | None = None
    target_hr: TargetRangeModel | None = None
    target_cadence: TargetRangeModel | None = None
    stroke: str | None = None
    equipment: str | None = None

    @classmethod
    def from_model(cls, step: models.Step) -> "StepOut":
        return cls(
            type=step.type,
            duration_type=step.duration_type,
            duration_value=step.duration_value,
            target_pace=PaceTargetOut.from_model(step.target_pace),
            note=step.note,
            exercise=step.exercise,
            target_power=TargetRangeModel.from_model(step.target_power),
            target_hr=TargetRangeModel.from_model(step.target_hr),
            target_cadence=TargetRangeModel.from_model(step.target_cadence),
            stroke=step.stroke,
            equipment=step.equipment,
        )


class RepeatBlockIn(BaseModel):
    reps: int
    steps: list[StepIn] = Field(default_factory=list)

    def to_model(self) -> models.RepeatBlock:
        return models.RepeatBlock(reps=self.reps, steps=[s.to_model() for s in self.steps])


class RepeatBlockOut(BaseModel):
    reps: int
    steps: list[StepOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, block: models.RepeatBlock) -> "RepeatBlockOut":
        return cls(reps=block.reps, steps=[StepOut.from_model(s) for s in block.steps])


# A session's step list is heterogeneous, and the two shapes are told apart by their
# required fields alone (a block has `reps`, a step has `type`/`duration_*`), so no
# discriminator field is needed -- but the block must come first, since pydantic tries
# the members left to right.
SessionStepIn = RepeatBlockIn | StepIn
SessionStepOut = RepeatBlockOut | StepOut


class ShortVariantIn(BaseModel):
    title: str
    description: str | None = None
    steps: list[SessionStepIn] = Field(default_factory=list)

    def to_model(self) -> models.ShortVariant:
        return models.ShortVariant(
            title=self.title,
            description=self.description,
            steps=[s.to_model() for s in self.steps],
        )


class ShortVariantOut(BaseModel):
    title: str
    description: str | None = None
    steps: list[SessionStepOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, sv: models.ShortVariant | None) -> "ShortVariantOut | None":
        if sv is None:
            return None
        return cls(
            title=sv.title,
            description=sv.description,
            steps=[
                RepeatBlockOut.from_model(s) if isinstance(s, models.RepeatBlock) else StepOut.from_model(s)
                for s in sv.steps
            ],
        )


class TrainingSessionIn(BaseModel):
    date: date_type
    sport: str
    title: str
    description: str | None = None
    steps: list[SessionStepIn] = Field(default_factory=list)
    # Optional on create: the client may choose the id so it can navigate to the new
    # session before the request returns. Ignored everywhere else.
    id: UUID | None = None
    plan_id: str | None = None
    locked: bool | None = None
    priority: str = "flexible"
    min_duration_minutes: float | None = None
    short_variant: ShortVariantIn | None = None
    is_short_active: bool = False
    pool_length_m: float | None = None
    acknowledge_insufficient_data: bool = False

    def to_model(self) -> models.TrainingSession:
        return models.TrainingSession(
            date=self.date,
            sport=self.sport,
            title=self.title,
            description=self.description,
            steps=[s.to_model() for s in self.steps],
            priority=self.priority,
            min_duration_minutes=self.min_duration_minutes,
            short_variant=self.short_variant.to_model() if self.short_variant else None,
            is_short_active=self.is_short_active,
            pool_length_m=self.pool_length_m,
        )


class TrainingSessionOut(BaseModel):
    date: date_type
    sport: str
    title: str
    description: str | None = None
    steps: list[SessionStepOut] = Field(default_factory=list)
    # Set only on sessions stored in the plan (see plan_store.py); a session parsed from
    # a file or proposed by `/coach/plan` has none of the three yet.
    id: str | None = None
    origin: Literal["import", "manual", "ai"] | None = None
    locked: bool | None = None
    plan_id: str | None = None
    # Set when the stored steps could not be read: `steps` is then empty.
    warning: str | None = None
    priority: str = "flexible"
    min_duration_minutes: float | None = None
    short_variant: ShortVariantOut | None = None
    is_short_active: bool = False
    pool_length_m: float | None = None

    @classmethod
    def from_model(cls, session: models.TrainingSession) -> "TrainingSessionOut":
        return cls(
            date=session.date,
            sport=session.sport,
            title=session.title,
            description=session.description,
            steps=[
                RepeatBlockOut.from_model(s) if isinstance(s, models.RepeatBlock) else StepOut.from_model(s)
                for s in session.steps
            ],
            priority=session.priority,
            min_duration_minutes=session.min_duration_minutes,
            short_variant=ShortVariantOut.from_model(session.short_variant),
            is_short_active=session.is_short_active,
            pool_length_m=session.pool_length_m,
        )


class ParsePlanRequest(BaseModel):
    yaml_text: str


class RaceGoalOut(BaseModel):
    """The race the plan is written for. Every screen that reads it must also render
    without it -- `goal` is null for any plan that doesn't state one."""

    race_date: date_type
    distance_km: float
    name: str | None = None
    target_time_seconds: int | None = None
    elevation_gain_m: float | None = None
    # Derived, not stored: sent along so the phase label and the countdown are computed
    # in exactly one place (models.race_phase) rather than reimplemented per client.
    phase: str
    days_to_race: int

    @classmethod
    def from_model(cls, goal: models.RaceGoal) -> "RaceGoalOut":
        return cls(
            race_date=goal.race_date,
            distance_km=goal.distance_km,
            name=goal.name,
            target_time_seconds=goal.target_time_seconds,
            elevation_gain_m=getattr(goal, "elevation_gain_m", None),
            phase=models.race_phase(goal),
            days_to_race=models.days_to_race(goal),
        )

    def to_model(self) -> models.RaceGoal:
        return models.RaceGoal(
            race_date=self.race_date,
            distance_km=self.distance_km,
            name=self.name,
            target_time_seconds=self.target_time_seconds,
            elevation_gain_m=self.elevation_gain_m,
        )


class RaceGoalIn(BaseModel):
    """What a client may state. `phase`/`days_to_race` are absent on purpose: they are
    derived from the date, and accepting them would let a client claim a phase its own
    race date contradicts."""

    race_date: date_type
    distance_km: float = Field(gt=0)
    name: str | None = None
    target_time_seconds: int | None = Field(default=None, gt=0)
    elevation_gain_m: float | None = Field(default=None, ge=0)

    def to_model(self) -> models.RaceGoal:
        return models.RaceGoal(
            race_date=self.race_date,
            distance_km=self.distance_km,
            name=self.name,
            target_time_seconds=self.target_time_seconds,
            elevation_gain_m=self.elevation_gain_m,
        )


def stored_goal(raw: Any) -> models.RaceGoal | None:
    """A goal read back from the database. One that cannot be read (old data) is no goal,
    not a failed screen."""
    try:
        return RaceGoalIn.model_validate(raw).to_model() if raw else None
    except ValidationError:
        logger.warning("Obiettivo memorizzato non leggibile")
        return None


class ParsePlanResponse(BaseModel):
    sessions: list[TrainingSessionOut]
    goal: RaceGoalOut | None = None


# ---- the active plan, persisted server-side ---------------------------------------------------


class PlanIn(BaseModel):
    """An import: the plan-level facts and the sessions of a file, replacing the plan.

    `import` must be true for the sessions to be taken. A web client from before the
    server owned the plan still sends its whole session list here on every edit; without
    the marker that list is ignored, so an old tab cannot wipe ids and locks.
    """

    model_config = {"populate_by_name": True}

    yaml_text: str
    sessions: list[TrainingSessionIn]
    filename: str | None = None
    imported_at: str
    goal: RaceGoalIn | None = None
    is_import: bool = Field(False, alias="import")
    plan_id: str = "default"
    plan_name: str | None = None
    sports: list[str] | None = None
    mode: Literal["replace", "merge", "new_plan"] = "replace"


class PlanOut(BaseModel):
    id: str = "default"
    name: str = "Piano Principale"
    sports: list[str] = Field(default_factory=lambda: ["running"])
    is_active: bool = True
    yaml_text: str
    sessions: list[TrainingSessionOut]
    filename: str | None = None
    imported_at: str
    goal: RaceGoalOut | None = None

    @classmethod
    def from_model(cls, plan: db.UserPlan, sessions: list[dict]) -> "PlanOut":
        # The stored goal is the three stated facts; `phase` and `days_to_race` are
        # recomputed on every read, because both change with nothing but the date.
        goal = stored_goal(plan.goal)
        return cls(
            id=plan.id,
            name=plan.name,
            sports=plan.sports,
            is_active=plan.is_active,
            yaml_text=plan.yaml_text,
            sessions=[TrainingSessionOut.model_validate(s) for s in sessions],
            filename=plan.filename,
            imported_at=plan.imported_at,
            goal=RaceGoalOut.from_model(goal) if goal else None,
        )


class RenewalOut(BaseModel):
    """Whether a program goes on by itself and how far its sessions are written."""

    status: Literal["on", "ask", "off", "done", "paused"]
    detailed_until: date_type
    race_date: date_type | None = None
    # Set only when few days are left and the next weeks are not there yet.
    message: str | None = None


class PlanSummaryOut(BaseModel):
    renewal: RenewalOut | None = None
    id: str
    name: str
    sports: list[str]
    is_active: bool
    sessions_count: int
    goal: RaceGoalOut | None = None
    imported_at: str


class PlanListResponse(BaseModel):
    plans: list[PlanSummaryOut]
    active_plan_ids: list[str]


class PlanToggleActiveRequest(BaseModel):
    is_active: bool
    validation_token: str | None = None
    acknowledge_insufficient_data: bool = False


class PlanResponse(BaseModel):
    plan: PlanOut | None


class SessionPatch(BaseModel):
    """Only the fields sent change. A user edit locks the session; `locked: false` on its
    own is the user unlocking it."""

    date: date_type | None = None
    sport: str | None = None
    title: str | None = None
    description: str | None = None
    steps: list[SessionStepIn] | None = None
    locked: bool | None = None
    plan_id: str | None = None
    priority: str | None = None
    min_duration_minutes: float | None = None
    short_variant: ShortVariantIn | None = None
    is_short_active: bool | None = None
    pool_length_m: float | None = None

    def changes(self) -> dict:
        sent = self.model_dump(mode="json", exclude_unset=True)
        return sent


# ---- the race goal, before any plan exists to hold it -------------------------------------


class GoalResponse(BaseModel):
    goal: RaceGoalOut | None = None


class SetGoalRequest(BaseModel):
    goal: RaceGoalIn | None = None


class DeletePlanResponse(BaseModel):
    ok: bool


# ---- interaction events ---------------------------------------------------------------------


class EventBatchIn(BaseModel):
    """A batch of raw interaction events; each one is validated and trimmed by `interactions`."""

    session_id: str = Field(min_length=1, max_length=64)
    events: list[dict[str, Any]]
    app_version: str | None = Field(default=None, max_length=40)
    standalone: bool | None = None
    user_agent: str | None = Field(default=None, max_length=200)


# ---- agents (admin) ---------------------------------------------------------------------


class AgentSettingsIn(BaseModel):
    enabled: bool | None = None
    daily_budget_usd: float | None = Field(default=None, ge=0, le=50)
    monthly_budget_usd: float | None = Field(default=None, ge=0, le=500)


class AgentSettingsOut(BaseModel):
    enabled: bool
    hard_disabled: bool
    daily_budget_usd: float
    monthly_budget_usd: float
    spent_today_usd: float
    spent_month_usd: float


class AgentInfo(BaseModel):
    name: str
    description: str
    schedule: str
    max_steps: int
    max_cost_per_run_usd: float
    max_proposals_per_week: int
    last_success: datetime | None


class AgentsOverview(BaseModel):
    settings: AgentSettingsOut
    agents: list[AgentInfo]


class AgentRunOut(BaseModel):
    id: int
    agent: str
    trigger: str
    status: str
    started_at: datetime
    finished_at: datetime | None
    steps: int
    llm_calls: int
    cost_usd: float
    output: dict[str, Any]
    error: str | None


class AgentProposalOut(BaseModel):
    id: int
    agent: str
    run_id: int | None
    category: str
    title: str
    problem: str
    evidence: dict[str, Any]
    severity: str
    confidence: float
    proposal: str
    impact: str | None
    effort: str | None
    status: str
    created_at: datetime
    decided_at: datetime | None
    decision_note: str | None


class ProposalDecisionIn(BaseModel):
    status: Literal["approvata", "scartata", "realizzata", "nuova"]
    note: str | None = Field(default=None, max_length=500)


class AdminMe(BaseModel):
    is_admin: bool


class AdminIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class AdminOut(BaseModel):
    email: str
    added_by: str | None
    added_at: datetime


class AdminsOut(BaseModel):
    # Admins from the PASSO_ADMIN_USER_IDS env var: not listed by id, not removable here.
    bootstrap_count: int
    admins: list[AdminOut]


# ---- diff -----------------------------------------------------------------------------------


class ScheduledWorkoutOut(BaseModel):
    scheduled_workout_id: int
    workout_id: int
    date: date_type
    sport: str
    title: str

    @classmethod
    def from_model(cls, workout: garmin_sync.ScheduledWorkout) -> "ScheduledWorkoutOut":
        return cls(
            scheduled_workout_id=workout.scheduled_workout_id,
            workout_id=workout.workout_id,
            date=workout.date,
            sport=workout.sport,
            title=workout.title,
        )


class CalendarWorkoutOut(ScheduledWorkoutOut):
    # Set on the entry Passo holds for one of the user's sessions.
    passo_session_id: str | None = None


class ChangedSessionOut(BaseModel):
    session: TrainingSessionOut
    workout: ScheduledWorkoutOut
    local_hash: str
    remote_hash: str

    @classmethod
    def from_model(cls, changed: garmin_sync.ChangedSession) -> "ChangedSessionOut":
        return cls(
            session=TrainingSessionOut.from_model(changed.session),
            workout=ScheduledWorkoutOut.from_model(changed.workout),
            local_hash=changed.local_hash,
            remote_hash=changed.remote_hash,
        )


class ChangedSessionIn(BaseModel):
    """What the frontend echoes back to /plan/sync to request a replace.

    Carries the workout identity from a previously fetched diff, plus the (possibly
    user-edited, e.g. via the body-conflict screen) session to write in its place.
    """

    session: TrainingSessionIn
    scheduled_workout_id: int
    workout_id: int
    workout_date: date_type
    workout_sport: str
    workout_title: str

    def to_model(self) -> garmin_sync.ChangedSession:
        workout = garmin_sync.ScheduledWorkout(
            scheduled_workout_id=self.scheduled_workout_id,
            workout_id=self.workout_id,
            date=self.workout_date,
            sport=self.workout_sport,
            title=self.workout_title,
        )
        return garmin_sync.ChangedSession(
            session=self.session.to_model(), workout=workout, local_hash="", remote_hash=""
        )


class DiffRequest(BaseModel):
    check_content: bool = False


class DiffResponse(BaseModel):
    to_create: list[TrainingSessionOut]
    already_present: list[TrainingSessionOut]
    extra_on_garmin: list[ScheduledWorkoutOut]
    changed: list[ChangedSessionOut]
    content_checked: bool
    to_remove: list[ScheduledWorkoutOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, diff: garmin_sync.PlanDiff) -> "DiffResponse":
        return cls(
            to_create=[TrainingSessionOut.from_model(s) for s in diff.to_create],
            already_present=[TrainingSessionOut.from_model(s) for s in diff.already_present],
            extra_on_garmin=[ScheduledWorkoutOut.from_model(w) for w in diff.extra_on_garmin],
            changed=[ChangedSessionOut.from_model(c) for c in diff.changed],
            content_checked=diff.content_checked,
        )


# ---- sync job ---------------------------------------------------------------------------------


class StartSyncRequest(BaseModel):
    """Legacy payload fields are ignored. The sync source is the persisted plan."""


class StartSyncResponse(BaseModel):
    job_id: str


class CancelSyncResponse(BaseModel):
    ok: bool


class SyncItemResult(BaseModel):
    date: date_type
    sport: str
    title: str
    kind: Literal["create", "replace", "remove"]
    status: str  # "pending" | "ok" | "failed"
    error: str | None = None


class SyncJobStatus(BaseModel):
    job_id: str
    total: int
    completed: int
    status: str  # "running" | "done" | "cancelled" | "failed"
    cancel_requested: bool
    items: list[SyncItemResult]
    failure: str | None = None
    failure_category: str | None = None  # "auth_failed" | "rate_limited"


# ---- garmin connection --------------------------------------------------------------------


class ConnectRequest(BaseModel):
    email: str
    password: str
    mfa_code: str | None = None


class ConnectResponse(BaseModel):
    connected: bool
    mfa_required: bool = False


class ConnectMfaRequest(BaseModel):
    mfa_code: str


class GarminStatusResponse(BaseModel):
    connected: bool
    cooldown_active: bool
    retry_after_seconds: int = 0
    reason: str | None = None
    session_expires_in_days: int | None = None


class DeviceInfoResponse(BaseModel):
    device_name: str | None = None
    last_synced_at: datetime | None = None


class AthleteProfileResponse(BaseModel):
    """Who the connected account belongs to -- shared by /strava/athlete and
    /garmin/profile so the client can prefer one over the other without two shapes.
    Every field is optional: a connected account with no photo (or a name Garmin never
    filled in) is normal, and the avatar falls back on its own."""

    name: str | None = None
    image_url: str | None = None


class DisconnectResponse(BaseModel):
    connected: bool


class WorkoutsResponse(BaseModel):
    workouts: list[CalendarWorkoutOut]


class CompletedActivityOut(BaseModel):
    activity_id: int
    date: date_type
    sport: str
    title: str
    distance_km: float | None
    duration_min: float | None

    @classmethod
    def from_model(cls, activity: garmin_sync.CompletedActivity) -> "CompletedActivityOut":
        return cls(
            activity_id=activity.activity_id,
            date=activity.date,
            sport=activity.sport,
            title=activity.title,
            distance_km=activity.distance_km,
            duration_min=activity.duration_min,
        )


class ActivitiesResponse(BaseModel):
    activities: list[CompletedActivityOut]


class DeletionPreviewRequest(BaseModel):
    start: date_type
    end: date_type
    sport: str | None = None
    title_match: str | None = None


class DeletionPreviewResponse(BaseModel):
    selected: list[ScheduledWorkoutOut]


class GarminMutationConfirmation(BaseModel):
    confirm_external_ids: list[Annotated[int, Field(strict=True, gt=0)]] = Field(default_factory=list)


class DeletionApplyRequest(GarminMutationConfirmation):
    workouts: list[ScheduledWorkoutOut]
    # The Passo sessions the user was told would leave the plan too.
    confirm_passo_session_ids: list[str] = Field(default_factory=list)


class DeleteResultOut(BaseModel):
    workout: ScheduledWorkoutOut
    success: bool
    error: str | None = None
    # When the entry was a Passo session: it has left the database, `garmin_pending`
    # says Garmin has yet to confirm and `warning` what to tell the user.
    passo_session_id: str | None = None
    garmin_pending: bool = False
    warning: str | None = None

    _public_error = field_validator("error")(_public_garmin_error)


class DeletionApplyResponse(BaseModel):
    results: list[DeleteResultOut]


class RescheduleWorkoutRequest(GarminMutationConfirmation):
    workout: ScheduledWorkoutOut
    new_date: date_type
    # The Passo sessions the user was told would move too.
    confirm_passo_session_ids: list[str] = Field(default_factory=list)


class RescheduleResultOut(BaseModel):
    workout: ScheduledWorkoutOut
    success: bool
    error: str | None = None
    # As in DeleteResultOut, for a session moved in the database.
    passo_session_id: str | None = None
    garmin_pending: bool = False
    warning: str | None = None

    @classmethod
    def from_model(cls, result: garmin_sync.RescheduleResult) -> "RescheduleResultOut":
        return cls(workout=ScheduledWorkoutOut.from_model(result.workout), success=result.success, error=result.error)


# ---- body insights --------------------------------------------------------------------------


class SleepPhasesOut(BaseModel):
    deep_minutes: int | None = None
    light_minutes: int | None = None
    rem_minutes: int | None = None
    awake_minutes: int | None = None
    total_minutes: int | None = None
    score: int | None = None
    score_label: str | None = None

    @classmethod
    def from_model(cls, phases: "body_insights.SleepPhases | None") -> "SleepPhasesOut | None":
        if phases is None:
            return None
        return cls(
            deep_minutes=phases.deep_minutes,
            light_minutes=phases.light_minutes,
            rem_minutes=phases.rem_minutes,
            awake_minutes=phases.awake_minutes,
            total_minutes=phases.total_minutes,
            score=phases.score,
            score_label=phases.score_label,
        )


class ReadinessFactorOut(BaseModel):
    key: str
    label: str
    percent: int | None = None
    verdict: str | None = None


class HrvPointOut(BaseModel):
    date: date_type
    value_ms: int | None


class BiometricNormOut(BaseModel):
    mean: float
    sd: float
    normal_min: float
    normal_max: float
    sample_count: int
    has_personal_norm: bool = True

    @classmethod
    def from_model(cls, norm: "body_insights.BiometricNorm | None") -> "BiometricNormOut | None":
        if norm is None:
            return None
        return cls(
            mean=norm.mean,
            sd=norm.sd,
            normal_min=norm.normal_min,
            normal_max=norm.normal_max,
            sample_count=norm.sample_count,
            has_personal_norm=norm.has_personal_norm,
        )


class BodySnapshotResponse(BaseModel):
    date: date_type
    has_overnight_data: bool
    readiness_score: int | None = None
    readiness_message: str | None = None
    readiness_level: str | None = None
    readiness_factors: list[ReadinessFactorOut] = Field(default_factory=list)
    sleep: SleepPhasesOut | None = None
    hrv_last_night_ms: int | None = None
    hrv_seven_day: list[HrvPointOut] = Field(default_factory=list)
    resting_heart_rate: int | None = None
    resting_heart_rate_delta: int | None = None
    battery_percent: int | None = None
    stress_level: int | None = None
    rhr_norm: BiometricNormOut | None = None
    hrv_norm: BiometricNormOut | None = None
    overnight_reliability: str = "affidabile"
    overnight_reliability_note: str | None = None
    garmin_connected: bool = True

    @classmethod
    def from_model(cls, snapshot: "body_insights.BodySnapshot") -> "BodySnapshotResponse":
        return cls(
            date=snapshot.date,
            has_overnight_data=snapshot.has_overnight_data,
            readiness_score=snapshot.readiness_score,
            readiness_message=snapshot.readiness_message,
            readiness_level=snapshot.readiness_level,
            readiness_factors=[
                ReadinessFactorOut(key=f.key, label=f.label, percent=f.percent, verdict=f.verdict)
                for f in snapshot.readiness_factors
            ],
            sleep=SleepPhasesOut.from_model(snapshot.sleep),
            hrv_last_night_ms=snapshot.hrv_last_night_ms,
            hrv_seven_day=[HrvPointOut(date=d, value_ms=v) for d, v in snapshot.hrv_seven_day],
            resting_heart_rate=snapshot.resting_heart_rate,
            resting_heart_rate_delta=snapshot.resting_heart_rate_delta,
            battery_percent=snapshot.battery_percent,
            stress_level=snapshot.stress_level,
            rhr_norm=BiometricNormOut.from_model(snapshot.rhr_norm),
            hrv_norm=BiometricNormOut.from_model(snapshot.hrv_norm),
            overnight_reliability=getattr(snapshot, "overnight_reliability", "affidabile"),
            overnight_reliability_note=getattr(snapshot, "overnight_reliability_note", None),
            garmin_connected=snapshot.garmin_connected,
        )


class WeeklyLoadOut(BaseModel):
    """Garmin-actual weekly load only. "Planned" volume comes from the plan, which is
    client-side-only (design.md's state-mapping table) -- the frontend merges this
    completed series with its own client-computed planned-per-week bars for the
    screen-12 histogram; the backend never sees "planned" data at all.
    """

    week_start: date_type
    completed_load: float | None
    in_progress: bool


class LoadSnapshotResponse(BaseModel):
    weeks: list[WeeklyLoadOut]
    acute_chronic_ratio: float | None = None
    vo2max: float | None = None

    @classmethod
    def from_model(cls, snapshot: "body_insights.LoadSnapshot") -> "LoadSnapshotResponse":
        return cls(
            weeks=[
                WeeklyLoadOut(
                    week_start=w.week_start,
                    completed_load=w.completed_load,
                    in_progress=w.in_progress,
                )
                for w in snapshot.weeks
            ],
            acute_chronic_ratio=snapshot.acute_chronic_ratio,
            vo2max=snapshot.vo2max,
        )


# ---- fitness, fatigue, and form (CTL, ATL, TSB) -------------------------------------------


class FormStatusOut(BaseModel):
    key: str
    label: str
    caption: str
    color: str

    @classmethod
    def from_model(cls, status: "fitness_fatigue.FormStatus") -> "FormStatusOut":
        return cls(
            key=status.key,
            label=status.label,
            caption=status.caption,
            color=status.color,
        )


class FitnessFatiguePointOut(BaseModel):
    date: date_type
    ctl: float
    atl: float
    tsb: float
    load: float
    status: FormStatusOut
    is_projection: bool = False

    @classmethod
    def from_model(cls, pt: "fitness_fatigue.DailyMetrics") -> "FitnessFatiguePointOut":
        return cls(
            date=pt.date,
            ctl=pt.ctl,
            atl=pt.atl,
            tsb=pt.tsb,
            load=pt.load,
            status=FormStatusOut.from_model(pt.status),
            is_projection=pt.is_projection,
        )


class RaceTaperingOut(BaseModel):
    race_date: date_type
    race_name: str
    days_to_race: int
    projected_ctl: float
    projected_atl: float
    projected_tsb: float
    status: FormStatusOut
    verdict: str
    advice: str

    @classmethod
    def from_model(cls, a: "fitness_fatigue.RaceTaperingAssessment") -> "RaceTaperingOut":
        return cls(
            race_date=a.race_date,
            race_name=a.race_name,
            days_to_race=a.days_to_race,
            projected_ctl=a.projected_ctl,
            projected_atl=a.projected_atl,
            projected_tsb=a.projected_tsb,
            status=FormStatusOut.from_model(a.status),
            verdict=a.verdict,
            advice=a.advice,
        )


class FitnessFatigueResponse(BaseModel):
    current: FitnessFatiguePointOut
    history: list[FitnessFatiguePointOut]
    projection: list[FitnessFatiguePointOut]
    race_assessment: RaceTaperingOut | None = None

    @classmethod
    def from_model(cls, res: "fitness_fatigue.FitnessFatigueResult") -> "FitnessFatigueResponse":
        return cls(
            current=FitnessFatiguePointOut.from_model(res.current),
            history=[FitnessFatiguePointOut.from_model(p) for p in res.history],
            projection=[FitnessFatiguePointOut.from_model(p) for p in res.projection],
            race_assessment=RaceTaperingOut.from_model(res.race_assessment) if res.race_assessment else None,
        )


# ---- the plan, read against the race -------------------------------------------------------


class ObservationOut(BaseModel):
    key: str
    label: str
    detail: str
    severity: str


class WeekVolumeOut(BaseModel):
    week_start: date_type
    km: float
    sessions: int


class GoalFitRequest(BaseModel):
    """The sessions travel in the request for the same reason they do everywhere else:
    the plan lives on the device."""

    sessions: list[TrainingSessionIn] = Field(default_factory=list)
    goal: RaceGoalIn
    date: date_type | None = None


class GoalFitResponse(BaseModel):
    race_date: date_type
    days_to_race: int
    phase: str
    alignment: str
    headline: str
    observations: list[ObservationOut] = Field(default_factory=list)
    sessions_ahead: int
    weeks_covered: int
    last_session_date: date_type | None = None
    longest_run_km: float | None = None
    longest_run_date: date_type | None = None
    longest_run_guide_km: float | None = None
    peak_week_km: float | None = None
    weekly_volume: list[WeekVolumeOut] = Field(default_factory=list)
    quality_sessions: int = 0
    sessions_without_detail: int = 0

    @classmethod
    def from_model(cls, fit: "goal_fit.GoalFit") -> "GoalFitResponse":
        return cls(
            race_date=fit.race_date,
            days_to_race=fit.days_to_race,
            phase=fit.phase,
            alignment=fit.alignment,
            headline=fit.headline,
            observations=[
                ObservationOut(key=o.key, label=o.label, detail=o.detail, severity=o.severity)
                for o in fit.observations
            ],
            sessions_ahead=fit.sessions_ahead,
            weeks_covered=fit.weeks_covered,
            last_session_date=fit.last_session_date,
            longest_run_km=fit.longest_run_km,
            longest_run_date=fit.longest_run_date,
            longest_run_guide_km=fit.longest_run_guide_km,
            peak_week_km=fit.peak_week_km,
            weekly_volume=[
                WeekVolumeOut(week_start=w.week_start, km=round(w.km, 1), sessions=w.sessions)
                for w in fit.weekly_volume
            ],
            quality_sessions=fit.quality_sessions,
            sessions_without_detail=fit.sessions_without_detail,
        )


# ---- the day's verdict -------------------------------------------------------------------


class SignalOut(BaseModel):
    """One measurement that moved the verdict, carrying the figure that did it -- the
    screen shows these verbatim so the answer can be checked against the watch."""

    key: str
    label: str
    detail: str
    severity: str


class AlternativeOut(BaseModel):
    kind: str
    label: str
    detail: str


class DayVerdictRequest(BaseModel):
    """The plan lives on the device, so the session and the goal travel in the request --
    the same shape `/body/conflict` and `/nutrition/targets` already use."""

    date: date_type | None = None
    session: TrainingSessionIn | None = None
    goal: RaceGoalIn | None = None


class DayVerdictResponse(BaseModel):
    date: date_type
    state: str
    headline: str
    signals: list[SignalOut] = Field(default_factory=list)
    session_title: str | None = None
    session_demand: str | None = None
    action: str | None = None
    alternative: AlternativeOut | None = None
    phase: str | None = None
    has_data: bool = True
    garmin_connected: bool = True

    @classmethod
    def from_model(cls, verdict: "readiness.DayVerdict", *, garmin_connected: bool = True) -> "DayVerdictResponse":
        return cls(
            date=verdict.date,
            state=verdict.state,
            headline=verdict.headline,
            signals=[SignalOut(key=s.key, label=s.label, detail=s.detail, severity=s.severity) for s in verdict.signals],
            session_title=verdict.session_title,
            session_demand=verdict.session_demand,
            action=verdict.action,
            alternative=(
                AlternativeOut(
                    kind=verdict.alternative.kind,
                    label=verdict.alternative.label,
                    detail=verdict.alternative.detail,
                )
                if verdict.alternative
                else None
            ),
            phase=verdict.phase,
            has_data=verdict.has_data,
            garmin_connected=garmin_connected,
        )


class ConflictOptionOut(BaseModel):
    kind: str
    label: str
    detail: str


class ConflictRequest(BaseModel):
    next_session: TrainingSessionIn | None = None


class ConflictResponse(BaseModel):
    has_conflict: bool
    signals: list[str] = Field(default_factory=list)
    options: list[ConflictOptionOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, assessment: "body_insights.ConflictAssessment") -> "ConflictResponse":
        return cls(
            has_conflict=assessment.has_conflict,
            signals=assessment.signals,
            options=[
                ConflictOptionOut(kind=o.kind, label=o.label, detail=o.detail)
                for o in assessment.options
            ],
        )


# ---- strava -------------------------------------------------------------------------------------


class StravaStatusResponse(BaseModel):
    connected: bool
    # Strava refused the stored authorization: only connecting again fixes it.
    needs_reconnect: bool = False
    # Last successful read from Strava, ISO 8601 UTC.
    last_sync_at: str | None = None


class StravaAuthorizeResponse(BaseModel):
    authorize_url: str


class StravaConnectRequest(BaseModel):
    code: str = Field(min_length=1, max_length=2048)
    state: str = Field(min_length=1, max_length=128)


class StravaConnectResponse(BaseModel):
    connected: bool


class StravaDisconnectResponse(BaseModel):
    connected: bool


class StravaActivityMatchRequest(BaseModel):
    session: TrainingSessionIn


class StravaActivityMatchResponse(BaseModel):
    matched: bool
    family: str | None = None
    activity_id: int | None = None
    title: str | None = None
    distance_km: float | None = None
    duration_min: float | None = None
    avg_pace_sec_per_km: float | None = None
    planned_distance_km: float | None = None
    planned_pace_sec_per_km: float | None = None
    average_heartrate: float | None = None
    max_heartrate: float | None = None
    elevation_gain_m: float | None = None
    felt_note: str | None = None
    plan_note: str | None = None
    gear_id: str | None = None
    gear_name: str | None = None


class StravaActivityMatchesRequest(BaseModel):
    sessions: list[TrainingSessionIn]


class StravaActivityMatchesResponse(BaseModel):
    # Keyed by each session's own ISO date (YYYY-MM-DD).
    matches: dict[str, StravaActivityMatchResponse]


class ShoeOut(BaseModel):
    id: str
    name: str
    distance_km: float
    wear_percent: float
    weeks_remaining: int | None = None
    retired: bool


class ShoesResponse(BaseModel):
    shoes: list[ShoeOut]


class RetireShoeResponse(BaseModel):
    id: str
    retired: bool


# ---- body metrics / nutrition -----------------------------------------------------------------


class BodyMetricsResponse(BaseModel):
    """The personal figures fuelling targets are scaled by.

    Every field optional, and `source` says which of Garmin's two weights answered (a
    scale reading, or the number typed into the profile years ago) so the UI can show
    its provenance instead of presenting both as the same fact.
    """

    weight_kg: float | None = None
    measured_on: date_type | None = None
    source: str | None = None  # "scale" | "profile"
    height_cm: float | None = None
    birth_date: date_type | None = None
    gender: str | None = None


class EnergyCheckOut(BaseModel):
    """What the day costs against what the targets provide.

    On the wire, and on screen, because it is the figure that makes a carbohydrate
    number checkable -- see `nutrition.EnergyCheck`.
    """

    need_kcal: int | None = None
    resting_kcal: int | None = None
    training_kcal: int
    target_kcal: tuple[int, int]
    trimmed: bool

    @classmethod
    def from_model(cls, energy: "nutrition.EnergyCheck | None") -> "EnergyCheckOut | None":
        if energy is None:
            return None
        return cls(
            need_kcal=energy.need_kcal,
            resting_kcal=energy.resting_kcal,
            training_kcal=energy.training_kcal,
            target_kcal=energy.target_kcal,
            trimmed=energy.trimmed,
        )


class DayTargetOut(BaseModel):
    date: date_type
    session_title: str | None = None
    load: str  # nutrition.SessionLoad
    duration_minutes: float | None = None
    carb_g_per_kg: tuple[float, float]
    protein_g_per_kg: tuple[float, float]
    fat_g_per_kg: tuple[float, float]
    carb_g: tuple[int, int] | None = None
    protein_g: tuple[int, int] | None = None
    fat_g: tuple[int, int] | None = None
    sport: str | None = None
    energy: EnergyCheckOut | None = None

    @classmethod
    def from_model(cls, target: "nutrition.DayTarget") -> "DayTargetOut":
        return cls(
            date=target.date,
            session_title=target.session_title,
            load=target.load,
            duration_minutes=target.duration_minutes,
            carb_g_per_kg=target.carb_g_per_kg,
            protein_g_per_kg=target.protein_g_per_kg,
            fat_g_per_kg=target.fat_g_per_kg,
            carb_g=target.carb_g,
            protein_g=target.protein_g,
            fat_g=target.fat_g,
            sport=target.sport,
            energy=EnergyCheckOut.from_model(target.energy),
        )


class PortionOut(BaseModel):
    food: str
    grams: int | None = None
    note: str | None = None

    @classmethod
    def from_model(cls, portion: "nutrition.Portion") -> "PortionOut":
        return cls(food=portion.food, grams=portion.grams, note=portion.note)


class MealSlotOut(BaseModel):
    key: str
    name: str
    timing: str
    carb_g: int
    protein_g: int
    portions: list[PortionOut] = Field(default_factory=list)
    note: str | None = None
    # "13:00": where the meal sits once the session has been placed in the day.
    clock: str | None = None
    role: Literal["pre", "post"] | None = None

    @classmethod
    def from_model(cls, slot: "nutrition.MealSlot") -> "MealSlotOut":
        return cls(
            key=slot.key,
            name=slot.name,
            timing=slot.timing,
            carb_g=slot.carb_g,
            protein_g=slot.protein_g,
            portions=[PortionOut.from_model(p) for p in slot.portions],
            note=slot.note,
            clock=slot.clock,
            role=slot.role,
        )


class DuringSessionOut(BaseModel):
    carb_g_per_hour: tuple[int, int]
    total_carb_g: tuple[int, int]
    note: str

    @classmethod
    def from_model(cls, during: "nutrition.DuringSession | None") -> "DuringSessionOut | None":
        if during is None:
            return None
        return cls(
            carb_g_per_hour=during.carb_g_per_hour, total_carb_g=during.total_carb_g, note=during.note
        )


class RecoveryWindowOut(BaseModel):
    carb_g: int
    protein_g: int
    note: str
    portions: list[PortionOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, window: "nutrition.RecoveryWindow | None") -> "RecoveryWindowOut | None":
        if window is None:
            return None
        return cls(
            carb_g=window.carb_g,
            protein_g=window.protein_g,
            note=window.note,
            portions=[PortionOut.from_model(p) for p in window.portions],
        )


class FuelTargetsRequest(BaseModel):
    """Active Passo programs supply planned sessions. Accounts without a stored program
    can provide sessions from their Garmin calendar.

    The back-to-back rule also uses sessions scheduled for the day after tomorrow.
    """

    date: date_type | None = None
    sessions: list[TrainingSessionIn] = Field(default_factory=list)
    # A weight typed in by the user wins over Garmin's. Omitted means "ask Garmin".
    weight_kg: float | None = None
    # When in the day today's session happens. A plan has dates, not times, so this is
    # the user's answer -- it moves the meals around the session, never the grams.
    session_slot: Literal["mattina", "mezzogiorno", "pomeriggio", "sera"] = "pomeriggio"


class FuelTargetsResponse(BaseModel):
    date: date_type
    weight_kg: float | None = None
    weight_source: str | None = None  # "scale" | "profile" | "manual" | "reference"
    today: DayTargetOut
    tomorrow: DayTargetOut
    advice: str
    # How today's numbers become actual plates. Empty only when there is no weight to
    # size one by.
    meals: list[MealSlotOut] = Field(default_factory=list)
    during: DuringSessionOut | None = None
    recovery: RecoveryWindowOut | None = None
    # The model's sentence is fetched separately (/nutrition/narrative) so this response
    # stays instant; it is null here by construction, never "not yet loaded".
    narrative: str | None = None
    # Where the session was placed ("pomeriggio" -> "18:00"); both null on a rest day.
    session_slot: str | None = None
    session_clock: str | None = None

    @classmethod
    def from_model(cls, fuelling: "nutrition.DailyFuelling") -> "FuelTargetsResponse":
        return cls(
            date=fuelling.date,
            weight_kg=fuelling.weight_kg,
            weight_source=fuelling.weight_source,
            today=DayTargetOut.from_model(fuelling.today),
            tomorrow=DayTargetOut.from_model(fuelling.tomorrow),
            advice=fuelling.advice,
            meals=[MealSlotOut.from_model(m) for m in fuelling.meals],
            during=DuringSessionOut.from_model(fuelling.during),
            recovery=RecoveryWindowOut.from_model(fuelling.recovery),
            session_slot=fuelling.session_slot,
            session_clock=fuelling.session_clock,
        )


class NarrativeResponse(BaseModel):
    text: str
    # "model" or "template". Not for display -- the screen must read the same either way
    # -- but the difference matters when debugging why a sentence is dull.
    source: str


class FoodEntryOut(BaseModel):
    id: int
    date: date_type
    logged_at: datetime
    source: str
    description: str | None = None
    kcal: float | None = None
    carb_g: float | None = None
    protein_g: float | None = None
    fat_g: float | None = None
    confidence: str | None = None
    corrected: bool = False
    # Multiple of the photographed/described plate actually eaten. The macros above
    # already include it -- they are always what was eaten.
    portion: float = 1.0
    # Null unless a low-quality thumbnail was saved alongside this entry -- the full
    # photo is never written to disk (see `db.py`), only the small client-compressed
    # copy used for the meal-list icon. A `data:` URI, not a link: every route requires
    # a bearer token (`api/auth.py`), which a plain `<img src>` has no way to attach, so
    # the bytes ride along in this same JSON response instead of a fetch-by-id endpoint.
    image_url: str | None = None

    @classmethod
    def from_model(cls, entry: "db.FoodEntry") -> "FoodEntryOut":
        return cls(
            id=entry.id,
            date=entry.date,
            logged_at=entry.logged_at,
            source=entry.source,
            description=entry.description,
            kcal=entry.kcal,
            carb_g=entry.carb_g,
            protein_g=entry.protein_g,
            fat_g=entry.fat_g,
            confidence=entry.confidence,
            corrected=entry.corrected,
            portion=entry.portion,
            image_url=(
                f"data:image/jpeg;base64,{base64.b64encode(entry.thumbnail).decode('ascii')}"
                if entry.thumbnail
                else None
            ),
        )


class DayTotals(BaseModel):
    kcal: float = 0
    carb_g: float = 0
    protein_g: float = 0
    fat_g: float = 0
    entries: int = 0


class FoodDayResponse(BaseModel):
    date: date_type
    entries: list[FoodEntryOut] = Field(default_factory=list)
    totals: DayTotals


class DayTotalsOut(DayTotals):
    date: date_type


class FoodHistoryResponse(BaseModel):
    days: list[DayTotalsOut] = Field(default_factory=list)


class ManualEntryRequest(BaseModel):
    """Logging a meal without a photo -- the way out when the model is unavailable, the
    photo is unreadable, or the user simply knows what they ate."""

    date: date_type
    description: str | None = None
    kcal: float | None = None
    carb_g: float | None = None
    protein_g: float | None = None
    fat_g: float | None = None


class DescribeMealRequest(BaseModel):
    """A meal typed out instead of photographed. The text is the whole input: the model
    turns it into the same `MacroEstimate` shape a photo produces, so both paths land in
    the same review screen and the same row."""

    date: date_type
    text: str = Field(min_length=2, max_length=400)


class FoodEntriesResponse(BaseModel):
    """Every entry in a range, for the meal diary. Flat and newest-first: the client
    groups by `date`, which it has to do anyway to print day headings."""

    entries: list[FoodEntryOut] = Field(default_factory=list)


class EntryPatchRequest(BaseModel):
    """A correction. Every field optional: an untouched field keeps its estimate, and
    sending any of them marks the entry as corrected by the user.

    `portion` is the exception: it says how much of the plate was eaten (0.5 = half,
    2 = double) and rescales the macros not sent alongside it, without marking the
    entry corrected -- the numbers are still the model's, just multiplied
    (see `db.update_entry`)."""

    description: str | None = None
    kcal: float | None = None
    carb_g: float | None = None
    protein_g: float | None = None
    fat_g: float | None = None
    portion: float | None = Field(default=None, gt=0, le=10)


class DeleteEntryResponse(BaseModel):
    deleted: bool


class NutritionConfigResponse(BaseModel):
    """What the client needs to pick between the working and the degraded states --
    and, for the photo path, to tell the user plainly that a plate photo leaves the
    machine before they take one."""

    configured: bool
    text_model: str
    vision_model: str
    photo_upload_enabled: bool


# ---- coach / technique ----------------------------------------------------------------------


class FormMetricOut(BaseModel):
    key: str
    label: str
    value: float
    unit: str
    display: str
    verdict: str
    reference: str
    meaning: str
    cue: str | None = None

    @classmethod
    def from_model(cls, metric: "technique.FormMetric") -> "FormMetricOut":
        return cls(
            key=metric.key,
            label=metric.label,
            value=metric.value,
            unit=metric.unit,
            display=metric.display,
            verdict=metric.verdict,
            reference=metric.reference,
            meaning=metric.meaning,
            cue=metric.cue,
        )


class PacingReadOut(BaseModel):
    kind: str
    first_half_pace_sec_per_km: float | None = None
    second_half_pace_sec_per_km: float | None = None
    drift_percent: float | None = None
    detail: str
    verdict: str

    @classmethod
    def from_model(cls, pacing: "technique.PacingRead | None") -> "PacingReadOut | None":
        if pacing is None:
            return None
        return cls(
            kind=pacing.kind,
            first_half_pace_sec_per_km=pacing.first_half_pace_sec_per_km,
            second_half_pace_sec_per_km=pacing.second_half_pace_sec_per_km,
            drift_percent=pacing.drift_percent,
            detail=pacing.detail,
            verdict=pacing.verdict,
        )


class ActivityFormResponse(BaseModel):
    activity_id: int
    date: date_type
    sport: str
    title: str
    distance_km: float | None = None
    duration_min: float | None = None
    average_pace_sec_per_km: float | None = None
    average_heart_rate: int | None = None
    metrics: list[FormMetricOut] = Field(default_factory=list)
    pacing: PacingReadOut | None = None
    headline: str
    focus: str | None = None
    has_metrics: bool

    @classmethod
    def from_model(cls, form: "technique.ActivityForm") -> "ActivityFormResponse":
        return cls(
            activity_id=form.activity_id,
            date=form.date,
            sport=form.sport,
            title=form.title,
            distance_km=form.distance_km,
            duration_min=form.duration_min,
            average_pace_sec_per_km=form.average_pace_sec_per_km,
            average_heart_rate=form.average_heart_rate,
            metrics=[FormMetricOut.from_model(m) for m in form.metrics],
            pacing=PacingReadOut.from_model(form.pacing),
            headline=form.headline,
            focus=form.focus,
            has_metrics=form.has_metrics,
        )


class TrendPointOut(BaseModel):
    date: date_type
    value: float


class MetricTrendOut(BaseModel):
    key: str
    label: str
    unit: str
    points: list[TrendPointOut]
    current: float
    baseline: float
    delta: float
    delta_percent: float
    direction: str
    detail: str

    @classmethod
    def from_model(cls, trend: "technique.MetricTrend") -> "MetricTrendOut":
        return cls(
            key=trend.key,
            label=trend.label,
            unit=trend.unit,
            points=[TrendPointOut(date=p.date, value=p.value) for p in trend.points],
            current=trend.current,
            baseline=trend.baseline,
            delta=trend.delta,
            delta_percent=trend.delta_percent,
            direction=trend.direction,
            detail=trend.detail,
        )


class CoachTrendRequest(BaseModel):
    """The activities to follow, newest first.

    The ids travel in the request rather than being re-derived server-side for the same
    reason the plan does on `/nutrition/targets`: the client already has the activity
    list on screen, and having the server list them again would mean two sources of
    truth for which sessions the trend covers.
    """

    activity_ids: list[int] = Field(default_factory=list)


class CoachTrendResponse(BaseModel):
    sessions_read: int
    trends: list[MetricTrendOut] = Field(default_factory=list)


# ---- planned against executed ------------------------------------------------------------


class ExecutionRequest(BaseModel):
    """The sessions to check, with their steps.

    The whole block travels, not a date range: the intent of each session comes from its
    own steps (`nutrition.classify_load`), and the server holds no copy of the plan.
    """

    sessions: list[TrainingSessionIn] = Field(default_factory=list)

    def date_key(self) -> str:
        days = sorted(s.date.isoformat() for s in self.sessions)
        return f"{days[0]}:{days[-1]}" if days else "vuoto"


class ZonesOut(BaseModel):
    threshold_hr: int
    aerobic_hr: int
    source: str
    describe: str

    @classmethod
    def from_model(cls, zones: "intensity.Zones") -> "ZonesOut":
        return cls(
            threshold_hr=zones.threshold_hr,
            aerobic_hr=zones.aerobic_hr,
            source=zones.source,
            describe=zones.describe(),
        )


class TimeInZoneOut(BaseModel):
    easy_seconds: int
    grey_seconds: int
    hard_seconds: int

    @classmethod
    def from_model(cls, zones: "intensity.TimeInZone") -> "TimeInZoneOut":
        return cls(
            easy_seconds=zones.easy_seconds, grey_seconds=zones.grey_seconds, hard_seconds=zones.hard_seconds
        )


class SessionExecutionOut(BaseModel):
    activity_id: int
    date: date_type
    title: str
    intent: str
    zones: TimeInZoneOut
    honoured: bool | None = None
    detail: str
    hr_quality: str | None = None
    spikes_repaired: int = 0

    @classmethod
    def from_model(cls, execution: "intensity.SessionExecution") -> "SessionExecutionOut":
        return cls(
            activity_id=execution.activity_id,
            date=execution.date,
            title=execution.title,
            intent=execution.intent,
            zones=TimeInZoneOut.from_model(execution.zones),
            honoured=execution.honoured,
            detail=execution.detail,
            hr_quality=execution.hr_quality,
            spikes_repaired=execution.spikes_repaired,
        )


class FindingOut(BaseModel):
    key: str
    headline: str
    measured: str
    evidence: str
    standard: str | None = None
    action: str | None = None
    severity: str

    @classmethod
    def from_model(cls, finding: "intensity.Finding") -> "FindingOut":
        return cls(
            key=finding.key,
            headline=finding.headline,
            measured=finding.measured,
            evidence=finding.evidence,
            standard=finding.standard,
            action=finding.action,
            severity=finding.severity,
        )


class BlockDistributionOut(BaseModel):
    sessions: int
    from_date: date_type
    to_date: date_type
    zones: TimeInZoneOut
    easy_share: float
    grey_share: float
    hard_share: float
    easy_planned: int
    easy_honoured: int
    findings: list[FindingOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, block: "intensity.BlockDistribution") -> "BlockDistributionOut":
        return cls(
            sessions=block.sessions,
            from_date=block.from_date,
            to_date=block.to_date,
            zones=TimeInZoneOut.from_model(block.zones),
            easy_share=block.easy_share,
            grey_share=block.grey_share,
            hard_share=block.hard_share,
            easy_planned=block.easy_planned,
            easy_honoured=block.easy_honoured,
            findings=[FindingOut.from_model(f) for f in block.findings],
        )


class ExecutionBlockResponse(BaseModel):
    """Null `zones` means there is no lactate-threshold estimate to anchor on, which the
    screen reports rather than papering over with an age formula."""

    zones: ZonesOut | None = None
    block: BlockDistributionOut | None = None
    sessions: list[SessionExecutionOut] = Field(default_factory=list)

    @classmethod
    def from_models(
        cls,
        zones: "intensity.Zones | None",
        block: "intensity.BlockDistribution | None",
        executions: list["intensity.SessionExecution"],
    ) -> "ExecutionBlockResponse":
        return cls(
            zones=ZonesOut.from_model(zones) if zones else None,
            block=BlockDistributionOut.from_model(block) if block else None,
            sessions=[SessionExecutionOut.from_model(e) for e in executions],
        )


# ---- the coach plan ------------------------------------------------------------------------


class PaceEstimateOut(BaseModel):
    heart_rate: int
    sec_per_km: int
    slower_sec_per_km: int
    faster_sec_per_km: int
    samples: int
    source: Literal["misurato", "manual"] = "misurato"

    @classmethod
    def from_model(cls, estimate: "paces.PaceEstimate | None") -> "PaceEstimateOut | None":
        if estimate is None:
            return None
        return cls(
            heart_rate=estimate.heart_rate,
            sec_per_km=estimate.sec_per_km,
            slower_sec_per_km=estimate.slower_sec_per_km,
            faster_sec_per_km=estimate.faster_sec_per_km,
            samples=estimate.samples,
            source=estimate.source,
        )


class PaceProfileOut(BaseModel):
    """The paces measured out of this athlete's own streams, with the sample count that
    backs each -- a pace from four hundred samples and one from eighty thousand are not
    the same claim."""

    easy: PaceEstimateOut | None = None
    threshold: PaceEstimateOut | None = None


class PrescriptionOut(BaseModel):
    key: str
    title: str
    rationale: str
    expected: str
    evidence: str
    heart_rate_cap: int | None = None
    priority: int
    session: TrainingSessionOut

    @classmethod
    def from_model(cls, item: "prescription.Prescription") -> "PrescriptionOut":
        return cls(
            key=item.key,
            title=item.title,
            rationale=item.rationale,
            expected=item.expected,
            evidence=item.evidence,
            heart_rate_cap=item.heart_rate_cap,
            priority=item.priority,
            session=TrainingSessionOut.from_model(item.session),
        )


class SensitivityRowOut(BaseModel):
    threshold_hr: int
    aerobic_hr: int
    is_estimate: bool
    easy_share: float
    grey_share: float
    hard_share: float


class CoachPlanResponse(BaseModel):
    """Null `zones` means no lactate-threshold estimate to anchor on; null `block` means
    the threshold is there but no running with a heart-rate stream is."""

    zones: ZonesOut | None = None
    block: BlockDistributionOut | None = None
    profile: PaceProfileOut | None = None
    prescriptions: list[PrescriptionOut] = Field(default_factory=list)
    sensitivity: list[SensitivityRowOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, plan: "prescription.CoachPlan") -> "CoachPlanResponse":
        return cls(
            zones=ZonesOut.from_model(plan.zones),
            block=BlockDistributionOut.from_model(plan.block),
            profile=PaceProfileOut(
                easy=PaceEstimateOut.from_model(plan.profile.easy),
                threshold=PaceEstimateOut.from_model(plan.profile.threshold),
            ),
            prescriptions=[PrescriptionOut.from_model(p) for p in plan.prescriptions],
            sensitivity=[SensitivityRowOut(**row) for row in plan.sensitivity],
        )


# ---- errors -----------------------------------------------------------------------------------


# ---- the athlete's level ---------------------------------------------------------------------


class CriterionOut(BaseModel):
    key: str
    label: str
    measured: float
    required: float
    unit: str
    met: bool

    @classmethod
    def from_model(cls, criterion: "levels.Criterion") -> "CriterionOut":
        return cls(
            key=criterion.key,
            label=criterion.label,
            measured=criterion.measured,
            required=criterion.required,
            unit=criterion.unit,
            met=criterion.met,
        )


class AthleteLevelResponse(BaseModel):
    """`current` is what the level rests on (at level 3: what keeps you there); `next` is
    what the following level asks for, empty at level 3."""

    level: int
    level_name: str
    level_meaning: str
    effective_level: int
    state: Literal["attivo", "pausa", "ripresa"]
    current: list[CriterionOut]
    next: list[CriterionOut]
    missing: list[str]
    adaptation_mode: Literal["automatico", "proposta"]
    adaptation_mode_is_default: bool

    @classmethod
    def from_model(cls, assessment: "levels.LevelAssessment") -> "AthleteLevelResponse":
        return cls(
            level=assessment.level,
            level_name=assessment.name,
            level_meaning=levels.LEVEL_MEANINGS[assessment.level],
            effective_level=assessment.effective_level,
            state=assessment.state,
            current=[CriterionOut.from_model(c) for c in assessment.current],
            next=[CriterionOut.from_model(c) for c in assessment.next],
            missing=assessment.missing,
            adaptation_mode=assessment.adaptation_mode,
            adaptation_mode_is_default=assessment.adaptation_mode_is_default,
        )


class AdaptationModeRequest(BaseModel):
    """`null` goes back to the level's default."""

    mode: Literal["automatico", "proposta"] | None = None


# ---- plan limits ------------------------------------------------------------------------------


class RuleContextOut(BaseModel):
    effective_level: int
    recent_weekly_minutes: float | None
    recent_longest_run: float | None


class ViolationOut(BaseModel):
    key: str
    message: str
    measured: float
    limit: float
    level: int
    evidence: Literal["ricerca", "consenso", "prudenza"]
    warn_on_move: bool
    sessions: list[str]
    dates: list[date_type]


class ValidatePlanRequest(BaseModel):
    """Sessions to check; empty or absent means the stored plan's next three weeks."""

    sessions: list[TrainingSessionIn] = Field(default_factory=list)
    only_move_warnings: bool = False


class ValidatePlanResponse(BaseModel):
    context: RuleContextOut
    violations: list[ViolationOut]


# ---- move warnings ----------------------------------------------------------------------------


class MoveCheckRequest(BaseModel):
    session_id: UUID
    date: date_type
    # The day it was moved from, when the move has already been saved.
    from_date: date_type | None = None


class CheckSessionRequest(BaseModel):
    session_id: str | None = None
    date: date_type
    sport: str
    title: str = ""
    steps: list[dict] = Field(default_factory=list)
    priority: str | None = None


class MoveWarningOut(BaseModel):
    key: str
    message: str
    evidence: Literal["ricerca", "consenso", "prudenza"]
    dates: list[date_type]
    fingerprint: str


class MoveCheckResponse(BaseModel):
    warnings: list[MoveWarningOut]
    # The same session, easier, on the new day -- only when it clears every warning.
    adapted: TrainingSessionOut | None = None


class MoveDecisionRequest(BaseModel):
    session_id: UUID
    date: date_type
    choice: Literal["confermo", "adatta", "annulla"]
    warnings: list[MoveWarningOut]


class SessionVariantRequest(BaseModel):
    session_id: UUID | None = None
    session: TrainingSessionIn | None = None
    instruction: str = Field(default="", max_length=600)
    preset: str | None = None


class SessionVariantResponse(BaseModel):
    session: TrainingSessionOut
    reason: str
    source: Literal["ai", "regole"]
    warnings: list[MoveWarningOut] = Field(default_factory=list)


# ---- activities and day energy ----------------------------------------------------------------


class StoredActivityOut(BaseModel):
    activity_id: int
    day: date_type
    title: str
    sport: str | None
    family: str
    label: str
    start_time: datetime | None
    minutes: float
    distance_km: float | None
    kcal: int
    source: Literal["garmin", "strava", "stima", "manual"]
    # The planned session this activity ticks off, when there is one.
    plan_session_id: str | None = None
    # Perceived effort and notes of a workout entered by hand.
    rpe: int | None = None
    notes: str | None = None


class ActivitiesListResponse(BaseModel):
    activities: list[StoredActivityOut]


class ManualActivityIn(BaseModel):
    day: date_type
    sport: str
    title: str
    # The upper bounds only keep the derived figures storable.
    duration_min: float = Field(gt=0, le=10_000, allow_inf_nan=False)
    distance_km: float | None = Field(default=None, ge=0, le=10_000, allow_inf_nan=False)
    rpe: int = Field(default=6, ge=1, le=10)
    notes: str | None = None


class ManualActivityResponse(BaseModel):
    activity: StoredActivityOut


class ActivityEnergyOut(BaseModel):
    title: str
    sport: str | None
    family: str
    label: str
    start_time: datetime | None
    minutes: float
    distance_km: float | None
    kcal: int
    source: Literal["garmin", "strava", "stima", "manual"]


class DayEnergyResponse(BaseModel):
    date: date_type
    activities: list[ActivityEnergyOut]
    activities_kcal: int
    garmin_total_kcal: int | None
    garmin_active_kcal: int | None
    garmin_bmr_kcal: int | None
    steps: int | None
    estimate_kcal: int
    estimate_bmr_kcal: int
    estimate_steps_kcal: int
    spent_kcal: int
    spent_source: Literal["garmin", "stima"]
    intake_kcal: int
    entries: int
    training_day: bool
    missing_kcal: int | None
    message: str
    words: str

    @classmethod
    def from_model(cls, value) -> "DayEnergyResponse":
        from dataclasses import asdict

        return cls.model_validate(asdict(value))


# ---- nutrition compliance ---------------------------------------------------------------------


class ComplianceLineOut(BaseModel):
    macro: Literal["carb", "protein", "fat"]
    status: Literal["sotto", "dentro", "sopra"]
    logged_g: int
    target_g: tuple[int, int]
    missing_g: int
    message: str
    flagged: bool = False


class FuelStatusResponse(BaseModel):
    date: date_type
    totals: DayTotals
    lines: list[ComplianceLineOut]


# ---- plan adaptation --------------------------------------------------------------------------


class AdaptationEventOut(BaseModel):
    kind: str
    day: date_type
    message: str


class AdaptationChangeOut(BaseModel):
    date: date_type
    before: list[str]
    after: list[str]
    reason: str


class AdaptationOut(BaseModel):
    id: UUID
    status: Literal["pending", "applied", "undone", "rejected", "none", "stale"]
    day: date_type
    events: list[AdaptationEventOut]
    changes: list[AdaptationChangeOut]
    conflicts: list[str]
    source: str | None = None

    @classmethod
    def from_row(cls, row: dict) -> "AdaptationOut":
        return cls(
            id=row["id"],
            status=row["status"],
            day=row["day"],
            events=[AdaptationEventOut(kind=e["kind"], day=e["day"], message=e["message"]) for e in row["events"]],
            changes=[AdaptationChangeOut(**c) for c in row["changes"]],
            conflicts=row["conflicts"],
            source=row["source"],
        )


class AdaptationResponse(BaseModel):
    adaptation: AdaptationOut | None = None
    # The calendar is about to run out and the next weeks are not written.
    notice: str | None = None


# ---- progress ---------------------------------------------------------------------------------


class PointLineOut(BaseModel):
    date: date_type
    points: int
    reason: str


class BadgeOut(BaseModel):
    key: str
    title: str
    description: str
    earned: bool
    earned_on: date_type | None
    progress: int
    target: int


class MascotOut(BaseModel):
    state: Literal["esultanza", "corsa", "riposo", "attesa"]
    sentence: str


class ProgressResponse(BaseModel):
    streak: int
    tokens: int
    max_tokens: int
    week_points: int
    week_lines: list[PointLineOut]
    total_points: int
    badges: list[BadgeOut]
    mascot: MascotOut
    level: int
    level_name: str


# ---- weekly summary ---------------------------------------------------------------------------


class PainDayOut(BaseModel):
    date: date_type
    area: str | None


class NextWeekOut(BaseModel):
    monday: date_type
    planned_sessions: int
    planned_minutes: int
    reason: str | None = None


class WeekSummaryResponse(BaseModel):
    monday: date_type
    sunday: date_type
    complete: bool
    planned_sessions: int
    planned_minutes: int
    planned_days_trained: int | None
    planned_days: int
    planned_sessions_done: int
    done_sessions: int
    done_minutes: int
    days_trained: int
    streak_weeks: int
    checkin_days: int
    efforts: dict[str, int]
    tired_days: list[date_type]
    pain_days: list[PainDayOut]
    next_week: NextWeekOut | None = None
    headline: str
    highlights: list[str]
    week_points: int = 0
    point_lines: list[str] = Field(default_factory=list)
    badges: list[str] = Field(default_factory=list)
    food_days: int = 0
    carb_short_days: list[date_type] = Field(default_factory=list)

    @classmethod
    def from_model(cls, summary) -> "WeekSummaryResponse":
        from dataclasses import asdict

        return cls.model_validate(asdict(summary))


# ---- check-in ---------------------------------------------------------------------------------


class CheckInIn(BaseModel):
    effort: Literal["facile", "giusta", "dura", "troppo"] | None = None
    body: Literal["bene", "stanco", "dolore"]
    pain_area: Literal["piede", "caviglia", "polpaccio", "stinco", "ginocchio", "coscia", "anca", "schiena", "altro"] | None = None


class CheckInOut(CheckInIn):
    date: date_type


class CheckInsResponse(BaseModel):
    checkins: list[CheckInOut]


# ---- plan generation ------------------------------------------------------------------------


class SkeletonWeekOut(BaseModel):
    monday: date_type
    phase: str
    target_minutes: int
    long_run_minutes: int
    quality_sessions: int
    running_days: int
    lighter: bool
    reason: str
    phase_label: str | None = None


class GeneratedWeekOut(BaseModel):
    """A window week: the skeleton's entry and what it became once today's limits and
    the sessions already fixed in it were applied."""

    skeleton: SkeletonWeekOut
    first_day: date_type
    last_day: date_type
    target_minutes: int
    reason: str


class PlanConflictOut(BaseModel):
    date: date_type
    sport: str
    title: str


class GeneratePlanRequest(BaseModel):
    regenerate_skeleton: bool = False
    mode: Literal["rebuild", "augment", "adapt_current"] = "rebuild"
    sports: list[str] = Field(default_factory=lambda: ["running"])
    user_prompt: str | None = None
    plan_id: str = "default"


class GeneratePlanResponse(BaseModel):
    source: Literal["ai", "regole"]
    attempts: int
    start: date_type
    end: date_type
    weeks: list[GeneratedWeekOut]
    written: list[TrainingSessionOut]
    conflicts: list[PlanConflictOut]
    fallback_reason: str | None = None
    skeleton_regenerated: bool

    @classmethod
    def from_model(cls, result) -> "GeneratePlanResponse":
        window = result.window
        return cls(
            source=result.source,
            attempts=result.attempts,
            start=window.start,
            end=window.end,
            weeks=[
                GeneratedWeekOut(
                    skeleton=SkeletonWeekOut(**week.skeleton.to_dict()),
                    first_day=week.first_day,
                    last_day=week.last_day,
                    target_minutes=week.target,
                    reason=week.target_reason,
                )
                for week in window.weeks
            ],
            written=[TrainingSessionOut.model_validate(s) for s in result.written],
            conflicts=[PlanConflictOut(**{k: s[k] for k in ("date", "sport", "title")}) for s in result.conflicts],
            fallback_reason=result.fallback_reason,
            skeleton_regenerated=result.skeleton_regenerated,
        )


class SkeletonResponse(BaseModel):
    """The whole path of a program; the detailed sessions reach `detailed_until`."""

    weeks: list[SkeletonWeekOut] | None = None
    race_date: date_type | None = None
    detailed_until: date_type | None = None
    renewal: RenewalOut | None = None


def _check_recent_time(distance_km: float | None, seconds: int | None, day: date_type | None) -> None:
    if distance_km is None or seconds is None or day is None:
        raise ValueError("Di un tempo recente servono distanza, tempo e data.")
    if day > date_type.today():
        raise ValueError("La data del tempo recente è nel futuro.")
    if not 120 <= seconds / distance_km <= 1200:
        raise ValueError("Tempo e distanza non sono plausibili: controlla i valori.")


class RecentTimeIn(BaseModel):
    distance_km: float = Field(ge=0.4, le=100)
    seconds: int = Field(ge=60, le=100_000)
    date: date_type

    @model_validator(mode="after")
    def plausible(self) -> "RecentTimeIn":
        _check_recent_time(self.distance_km, self.seconds, self.date)
        return self


class PathPreviewRequest(BaseModel):
    distance_km: float | None = Field(default=None, gt=0, le=300)
    race_date: date_type | None = None
    target_time_seconds: int | None = Field(default=None, gt=0, le=500_000)
    weekly_minutes: float | None = Field(default=None, ge=0, le=3000)
    runs_per_week: int | None = Field(default=None, ge=0, le=7)
    recent_time: RecentTimeIn | None = None
    available_days: list[Annotated[int, Field(ge=0, le=6)]] | None = Field(default=None, min_length=1, max_length=7)
    weekday_minutes: int | None = Field(default=None, ge=0, le=600)
    weekend_minutes: int | None = Field(default=None, ge=0, le=600)
    long_run_day: int | None = Field(default=None, ge=0, le=6)
    # Absent: what is saved in the profile.
    injuries: list[str] | None = Field(default=None, max_length=20)
    experience: Literal["iniziato", "1_3_anni", "3_piu"] | None = None

    @model_validator(mode="after")
    def race_is_complete(self) -> "PathPreviewRequest":
        if (self.race_date is None) != (self.distance_km is None):
            raise ValueError("Per una gara servono sia la distanza sia la data.")
        return self


class PathPacesOut(BaseModel):
    easy: str
    threshold: str
    fast: str


class PathPreviewResponse(BaseModel):
    level: int
    basis: Literal["storico", "dichiarato"]
    race_date: date_type | None = None
    paces: PathPacesOut | None = None
    paces_source: Literal["storico", "tempo_recente"] | None = None
    weeks: list[SkeletonWeekOut]
    first_week: list[TrainingSessionOut]
    notes: list[str]


# ---- history sync ----------------------------------------------------------------------------


class HistorySyncResponse(BaseModel):
    """Whether this request started a sync. `started: false` is the normal answer: one
    is already running, or the last one was recent enough."""

    started: bool
    mode: str | None = None


# ---- aerobic efficiency & cardiac decoupling -----------------------------------------------


class EFPointOut(BaseModel):
    date: date_type
    activity_id: int
    ef: float
    avg_hr: float
    avg_pace_min_km: float
    duration_min: float
    distance_km: float
    decoupling_pct: float | None = None

    @classmethod
    def from_model(cls, pt: "aerobic_efficiency.EFPoint") -> "EFPointOut":
        return cls(
            date=pt.date,
            activity_id=pt.activity_id,
            ef=round(pt.ef, 4),
            avg_hr=round(pt.avg_hr, 1),
            avg_pace_min_km=round(pt.avg_pace_min_km, 2),
            duration_min=round(pt.duration_min, 1),
            distance_km=round(pt.distance_km, 2),
            decoupling_pct=round(pt.decoupling_pct, 1) if pt.decoupling_pct is not None else None,
        )


class EFTrendOut(BaseModel):
    current_ef: float
    ef_4w_ago: float
    change_pct: float
    slope: float
    classification: str  # "miglioramento" | "stabile" | "calo"

    @classmethod
    def from_model(cls, t: "aerobic_efficiency.EFTrend") -> "EFTrendOut":
        return cls(
            current_ef=round(t.current_ef, 4),
            ef_4w_ago=round(t.ef_4w_ago, 4),
            change_pct=round(t.change_pct, 1),
            slope=round(t.slope, 6),
            classification=t.classification,
        )


class EfficiencyFindingOut(BaseModel):
    key: str
    headline: str
    measured: str
    evidence: str
    standard: str | None = None
    action: str | None = None
    severity: str = "info"


class AerobicEfficiencyResponse(BaseModel):
    trend: EFTrendOut | None = None
    history: list[EFPointOut] = Field(default_factory=list)
    findings: list[EfficiencyFindingOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, res: "aerobic_efficiency.AerobicEfficiencyResult") -> "AerobicEfficiencyResponse":
        return cls(
            trend=EFTrendOut.from_model(res.trend) if res.trend else None,
            history=[EFPointOut.from_model(p) for p in res.history],
            findings=[
                EfficiencyFindingOut(
                    key=f.key,
                    headline=f.headline,
                    measured=f.measured,
                    evidence=f.evidence,
                    standard=f.standard,
                    action=f.action,
                    severity=f.severity,
                )
                for f in res.findings
            ],
        )


# ---- race prediction & goal confidence ----------------------------------------------------


class ReferenceEffortOut(BaseModel):
    activity_id: int
    date: date_type
    title: str
    distance_km: float
    duration_min: float
    pace_min_km: float
    avg_hr: int | None = None

    @classmethod
    def from_model(cls, ref: "race_prediction.ReferenceEffort") -> "ReferenceEffortOut":
        return cls(
            activity_id=ref.activity_id,
            date=ref.date,
            title=ref.title,
            distance_km=ref.distance_km,
            duration_min=ref.duration_min,
            pace_min_km=ref.pace_min_km,
            avg_hr=ref.avg_hr,
        )


class PredictionFactorOut(BaseModel):
    key: str
    label: str
    detail: str
    severity: str

    @classmethod
    def from_model(cls, f: "race_prediction.PredictionFactor") -> "PredictionFactorOut":
        return cls(key=f.key, label=f.label, detail=f.detail, severity=f.severity)


class AdherenceOut(BaseModel):
    sessions_planned: int
    sessions_done: int
    session_pct: float | None = None
    km_planned: float | None = None
    km_done: float
    volume_pct: float | None = None


class RiskOut(BaseModel):
    level: str
    acwr: float | None = None
    readiness_recent: float | None = None
    readiness_previous: float | None = None
    ramp_pct: float | None = None
    signals: list[PredictionFactorOut] = Field(default_factory=list)


class RacePredictionResponse(BaseModel):
    """Goal confidence, part 2 of the plan: a band and its three inputs, never a score."""

    status: str
    predicted_time_seconds: int | None = None
    predicted_time_formatted: str | None = None
    predicted_low_formatted: str | None = None
    predicted_high_formatted: str | None = None
    predicted_pace_formatted: str | None = None
    prediction_basis: str | None = None
    vo2max_time_formatted: str | None = None
    target_time_seconds: int | None = None
    target_time_formatted: str | None = None
    gap_seconds: int | None = None
    gap_formatted: str | None = None
    gap_pct: float | None = None
    band: str | None = None
    band_label: str | None = None
    band_lowered: bool = False
    softened: bool = False
    weeks_left: int
    phase: str
    headline: str
    summary: str
    adherence: AdherenceOut
    risk: RiskOut
    reference_effort: ReferenceEffortOut | None = None
    longest_completed_km: float | None = None
    guide_longest_km: float | None = None
    factors: list[PredictionFactorOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, res: "race_prediction.RacePredictionResult") -> "RacePredictionResponse":
        fmt = race_prediction.format_duration
        gap_fmt = None
        if res.gap_seconds is not None:
            gap_fmt = f"{'+' if res.gap_seconds > 0 else '−'}{fmt(abs(res.gap_seconds))}" if res.gap_seconds else "0:00"
        adh = res.adherence
        return cls(
            status=res.status,
            predicted_time_seconds=res.predicted_time_seconds,
            predicted_time_formatted=fmt(res.predicted_time_seconds) if res.predicted_time_seconds else None,
            predicted_low_formatted=fmt(res.predicted_low_seconds) if res.predicted_low_seconds else None,
            predicted_high_formatted=fmt(res.predicted_high_seconds) if res.predicted_high_seconds else None,
            predicted_pace_formatted=race_prediction.format_pace(res.predicted_pace_sec_km) if res.predicted_pace_sec_km else None,
            prediction_basis=res.prediction_basis,
            vo2max_time_formatted=fmt(res.vo2max_time_seconds) if res.vo2max_time_seconds else None,
            target_time_seconds=res.target_time_seconds,
            target_time_formatted=fmt(res.target_time_seconds) if res.target_time_seconds else None,
            gap_seconds=res.gap_seconds,
            gap_formatted=gap_fmt,
            gap_pct=res.gap_pct,
            band=res.band,
            band_label=res.band_label,
            band_lowered=res.band_lowered,
            softened=res.softened,
            weeks_left=res.weeks_left,
            phase=res.phase,
            headline=res.headline,
            summary=res.summary,
            adherence=AdherenceOut(
                sessions_planned=adh.sessions_planned,
                sessions_done=adh.sessions_done,
                session_pct=round(adh.session_ratio * 100) if adh.session_ratio is not None else None,
                km_planned=adh.km_planned,
                km_done=adh.km_done,
                volume_pct=round(adh.volume_ratio * 100) if adh.volume_ratio is not None else None,
            ),
            risk=RiskOut(
                level=res.risk.level,
                acwr=res.risk.acwr,
                readiness_recent=res.risk.readiness_recent,
                readiness_previous=res.risk.readiness_previous,
                ramp_pct=res.risk.ramp_pct,
                signals=[PredictionFactorOut.from_model(f) for f in res.risk.signals],
            ),
            reference_effort=ReferenceEffortOut.from_model(res.reference_effort) if res.reference_effort else None,
            longest_completed_km=res.longest_completed_km,
            guide_longest_km=res.guide_longest_km,
            factors=[PredictionFactorOut.from_model(f) for f in res.factors],
        )


# ---- zone recalibration & LTHR -----------------------------------------------------------


class ZoneBoundaryOut(BaseModel):
    zone_number: int
    name: str
    hr_min: int | None
    hr_max: int | None
    pace_min_sec: int | float | None
    pace_max_sec: int | float | None
    hr_range_formatted: str
    pace_range_formatted: str
    description: str

    @classmethod
    def from_model(cls, z: "zone_recalibration.ZoneBoundary") -> "ZoneBoundaryOut":
        return cls(
            zone_number=z.zone_number,
            name=z.name,
            hr_min=z.hr_min,
            hr_max=z.hr_max,
            pace_min_sec=z.pace_min_sec,
            pace_max_sec=z.pace_max_sec,
            hr_range_formatted=z.hr_range_formatted,
            pace_range_formatted=z.pace_range_formatted,
            description=z.description,
        )


class SupportingWorkoutOut(BaseModel):
    activity_id: int
    date: date_type
    title: str
    distance_km: float
    duration_min: float
    avg_hr: int
    avg_pace_sec_km: int
    avg_pace_formatted: str
    effort_type: str

    @classmethod
    def from_model(cls, w: "zone_recalibration.SupportingWorkout") -> "SupportingWorkoutOut":
        return cls(
            activity_id=w.activity_id,
            date=w.date,
            title=w.title,
            distance_km=w.distance_km,
            duration_min=w.duration_min,
            avg_hr=w.avg_hr,
            avg_pace_sec_km=w.avg_pace_sec_km,
            avg_pace_formatted=w.avg_pace_formatted,
            effort_type=w.effort_type,
        )


class ZoneRecalibrationResponse(BaseModel):
    status: str
    status_label: str
    status_color: str
    headline: str
    summary: str
    advice: str
    current_lthr: int | None = None
    estimated_lthr: int | None = None
    diff_lthr_bpm: int | None = None
    current_threshold_pace_sec: int | None = None
    estimated_threshold_pace_sec: int | None = None
    diff_pace_sec: int | None = None
    current_threshold_pace_formatted: str | None = None
    estimated_threshold_pace_formatted: str | None = None
    diff_pace_formatted: str | None = None
    zones: list[ZoneBoundaryOut] = Field(default_factory=list)
    supporting_workouts: list[SupportingWorkoutOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, res: "zone_recalibration.ZoneRecalibrationResult") -> "ZoneRecalibrationResponse":
        return cls(
            status=res.status,
            status_label=res.status_label,
            status_color=res.status_color,
            headline=res.headline,
            summary=res.summary,
            advice=res.advice,
            current_lthr=res.current_lthr,
            estimated_lthr=res.estimated_lthr,
            diff_lthr_bpm=res.diff_lthr_bpm,
            current_threshold_pace_sec=res.current_threshold_pace_sec,
            estimated_threshold_pace_sec=res.estimated_threshold_pace_sec,
            diff_pace_sec=res.diff_pace_sec,
            current_threshold_pace_formatted=res.current_threshold_pace_formatted,
            estimated_threshold_pace_formatted=res.estimated_threshold_pace_formatted,
            diff_pace_formatted=res.diff_pace_formatted,
            zones=[ZoneBoundaryOut.from_model(z) for z in res.zones],
            supporting_workouts=[SupportingWorkoutOut.from_model(w) for w in res.supporting_workouts],
        )


# ---- personal correlations (sleep / hrv vs performance) ---------------------------------


class CorrelationInsightOut(BaseModel):
    metric_x: str
    metric_y: str
    title: str
    headline: str
    finding: str
    action: str
    sample_size: int
    correlation_r: float | None = None
    significance: str
    good_band_label: str
    good_band_avg: str
    bad_band_label: str
    bad_band_avg: str
    delta_pct: float | None = None

    @classmethod
    def from_model(cls, ins: "correlations.CorrelationInsight") -> "CorrelationInsightOut":
        return cls(
            metric_x=ins.metric_x,
            metric_y=ins.metric_y,
            title=ins.title,
            headline=ins.headline,
            finding=ins.finding,
            action=ins.action,
            sample_size=ins.sample_size,
            correlation_r=ins.correlation_r,
            significance=ins.significance,
            good_band_label=ins.good_band_label,
            good_band_avg=ins.good_band_avg,
            bad_band_label=ins.bad_band_label,
            bad_band_avg=ins.bad_band_avg,
            delta_pct=ins.delta_pct,
        )


class PairedRunOut(BaseModel):
    date: str
    title: str
    sleep_hours: float | None = None
    hrv_ms: float | None = None
    pace_formatted: str
    ef: float


class PersonalCorrelationsResponse(BaseModel):
    status: str
    status_label: str
    status_color: str
    headline: str
    summary: str
    total_paired_runs: int
    insights: list[CorrelationInsightOut] = Field(default_factory=list)
    paired_runs: list[PairedRunOut] = Field(default_factory=list)

    @classmethod
    def from_model(cls, res: "correlations.PersonalCorrelationsResult") -> "PersonalCorrelationsResponse":
        return cls(
            status=res.status,
            status_label=res.status_label,
            status_color=res.status_color,
            headline=res.headline,
            summary=res.summary,
            total_paired_runs=res.total_paired_runs,
            insights=[CorrelationInsightOut.from_model(ins) for ins in res.insights],
            paired_runs=[
                PairedRunOut(
                    date=p["date"],
                    title=p["title"],
                    sleep_hours=p.get("sleep_hours"),
                    hrv_ms=p.get("hrv_ms"),
                    pace_formatted=p["pace_formatted"],
                    ef=p["ef"],
                )
                for p in res.paired_runs
            ],
        )


class ErrorResponse(BaseModel):
    category: str  # "validation_failed" | "auth_failed" | "rate_limited" | "mfa_required"
    message: str
    details: list[str] = Field(default_factory=list)
    retry_after_seconds: int | None = None


# ---- workout analysis ----------------------------------------------------------------------


class StreamBreakpointOut(BaseModel):
    time_sec: int
    distance_km: float
    kind: str
    headline: str
    detail: str
    before_metrics: dict[str, Any]
    after_metrics: dict[str, Any]

    @classmethod
    def from_model(cls, bp: "workout_analysis.StreamBreakpoint") -> "StreamBreakpointOut":
        return cls(
            time_sec=bp.time_sec,
            distance_km=bp.distance_km,
            kind=bp.kind,
            headline=bp.headline,
            detail=bp.detail,
            before_metrics=bp.before_metrics,
            after_metrics=bp.after_metrics,
        )


class CausalFindingOut(BaseModel):
    key: str
    category: str
    confidence: str
    evidence_badge: str
    title: str
    what_happened: str
    why_it_happened: str
    how_to_improve: str
    supporting_metrics: list[dict[str, str]] = Field(default_factory=list)

    @classmethod
    def from_model(cls, f: "workout_analysis.CausalFinding") -> "CausalFindingOut":
        return cls(
            key=f.key,
            category=f.category,
            confidence=f.confidence,
            evidence_badge=f.evidence_badge,
            title=f.title,
            what_happened=f.what_happened,
            why_it_happened=f.why_it_happened,
            how_to_improve=f.how_to_improve,
            supporting_metrics=f.supporting_metrics,
        )


class WorkoutSegmentOut(BaseModel):
    label: str
    start_km: float
    end_km: float
    duration_min: float
    avg_pace_formatted: str
    avg_pace_sec: int
    avg_hr: int | None = None
    avg_cadence: int | None = None
    avg_stride_m: float | None = None
    elevation_gain_m: float | None = None

    @classmethod
    def from_model(cls, seg: "workout_analysis.WorkoutSegment") -> "WorkoutSegmentOut":
        return cls(
            label=seg.label,
            start_km=seg.start_km,
            end_km=seg.end_km,
            duration_min=seg.duration_min,
            avg_pace_formatted=seg.avg_pace_formatted,
            avg_pace_sec=seg.avg_pace_sec,
            avg_hr=seg.avg_hr,
            avg_cadence=seg.avg_cadence,
            avg_stride_m=seg.avg_stride_m,
            elevation_gain_m=seg.elevation_gain_m,
        )


class RunLapOut(BaseModel):
    index: int
    intensity: Literal["active", "rest", "warmup", "cooldown"] | None = None
    distance_m: float | None = None
    duration_s: float
    avg_pace_sec: int | None = None
    avg_pace_formatted: str | None = None
    avg_hr: int | None = None
    max_hr: int | None = None


class RunRepeatOut(BaseModel):
    n: int
    distance_m: float | None = None
    duration_s: float
    avg_pace_sec: int | None = None
    avg_pace_formatted: str | None = None
    avg_hr: int | None = None
    recovery_s: float | None = None
    recovery_distance_m: float | None = None


class HrZoneTimeOut(BaseModel):
    zone: int = Field(ge=1, le=5)
    seconds: float
    low_bpm: int | None = None
    high_bpm: int | None = None


class WorkoutAnalysisResponse(BaseModel):
    activity_id: int
    date: date_type
    title: str
    sport: str
    duration_min: float
    distance_km: float
    avg_pace_formatted: str
    avg_hr: int | None = None
    verdict_status: str
    headline: str
    summary_deterministic: str
    coach_narrative: str | None = None
    breakpoints: list[StreamBreakpointOut] = Field(default_factory=list)
    findings: list[CausalFindingOut] = Field(default_factory=list)
    segments: list[WorkoutSegmentOut] = Field(default_factory=list)
    mechanics_summary: dict[str, Any] = Field(default_factory=dict)
    vigilia_context: dict[str, Any] = Field(default_factory=dict)
    hr_reliability: dict[str, Any] | None = None
    race_analysis: dict[str, Any] | None = None
    laps: list[RunLapOut] | None = None
    repeats: list[RunRepeatOut] | None = None
    hr_time_in_zones: list[HrZoneTimeOut] | None = None

    @classmethod
    def from_model(cls, res: "workout_analysis.WorkoutAnalysisResult") -> "WorkoutAnalysisResponse":
        return cls(
            activity_id=res.activity_id,
            date=res.date,
            title=res.title,
            sport=res.sport,
            duration_min=res.duration_min,
            distance_km=res.distance_km,
            avg_pace_formatted=res.avg_pace_formatted,
            avg_hr=res.avg_hr,
            verdict_status=res.verdict_status,
            headline=res.headline,
            summary_deterministic=res.summary_deterministic,
            coach_narrative=res.coach_narrative,
            breakpoints=[StreamBreakpointOut.from_model(b) for b in res.breakpoints],
            findings=[CausalFindingOut.from_model(f) for f in res.findings],
            segments=[WorkoutSegmentOut.from_model(s) for s in res.segments],
            mechanics_summary=res.mechanics_summary,
            vigilia_context=res.vigilia_context,
            hr_reliability=res.hr_reliability,
            race_analysis=res.race_analysis,
            laps=[RunLapOut(**l) for l in res.laps] if res.laps else None,
            repeats=[RunRepeatOut(**r) for r in res.repeats] if res.repeats else None,
            hr_time_in_zones=[HrZoneTimeOut(**z) for z in res.hr_time_in_zones] if res.hr_time_in_zones else None,
        )


class ConfirmFoodRequest(BaseModel):
    request_id: UUID
    date: date_type
    source: Literal["photo","text","manual"]
    description: str | None = Field(default=None,max_length=1000)
    kcal: float | None = Field(default=None,ge=0,allow_inf_nan=False)
    carb_g: float | None = Field(default=None,ge=0,allow_inf_nan=False)
    protein_g: float | None = Field(default=None,ge=0,allow_inf_nan=False)
    fat_g: float | None = Field(default=None,ge=0,allow_inf_nan=False)
    confidence: str | None = None
    corrected: bool = True
    portion: float = Field(default=1,gt=0,le=10)
    thumbnail_b64: str | None = Field(default=None,max_length=280000)


# ---- v2 profile: athlete data, settings, records, stats, account, AI credits ---------------

AthleteSex = Literal["uomo", "donna", "non_dico"]
AthleteExperience = Literal["iniziato", "1_3_anni", "3_piu"]
AthleteInjury = Literal["caviglia_achille", "ginocchio", "polpaccio", "anca_schiena", "piede"]


class AthleteDataIn(BaseModel):
    """`PUT /profile/athlete`: the onboarding answers, replaced as a whole. Every field is
    optional (the athlete may skip any question); what is sent must be plausible."""

    model_config = ConfigDict(extra="forbid")

    birth_year: int | None = Field(default=None, ge=1920)
    height_cm: float | None = Field(default=None, ge=100, le=250, allow_inf_nan=False)
    weight_kg: float | None = Field(default=None, ge=25, le=300, allow_inf_nan=False)
    sex: AthleteSex | None = None
    experience: AthleteExperience | None = None
    runs_per_week: int | None = Field(default=None, ge=1, le=7)
    injuries: list[AthleteInjury] = Field(default_factory=list, max_length=5)
    # What a plan starts from while the history is thin; kept when not sent.
    weekly_minutes: float | None = Field(default=None, ge=0, le=3000, allow_inf_nan=False)
    recent_distance_km: float | None = Field(default=None, ge=0.4, le=100, allow_inf_nan=False)
    recent_seconds: int | None = Field(default=None, ge=60, le=100_000)
    recent_date: date_type | None = None
    # The `updated_at` the caller read (null: no profile yet). Sent, the write is refused
    # with 409 `profile_changed` when the profile has moved on; not sent, it can only
    # create the profile or repeat what is stored (`athlete.save_unversioned`).
    # Not one of the answers, so left out of the dump.
    expected_updated_at: datetime | None = Field(default=None, exclude=True)

    @model_validator(mode="after")
    def _whole_recent_time(self) -> "AthleteDataIn":
        parts = (self.recent_distance_km, self.recent_seconds, self.recent_date)
        if any(part is not None for part in parts):
            _check_recent_time(*parts)
        return self

    @field_validator("birth_year")
    @classmethod
    def _plausible_birth_year(cls, value: int | None) -> int | None:
        if value is not None and value > date_type.today().year - 10:
            raise ValueError("Anno di nascita non plausibile")
        return value

    @field_validator("injuries")
    @classmethod
    def _unique_injuries(cls, value: list[str]) -> list[str]:
        return sorted(set(value))


class AthleteDataOut(BaseModel):
    birth_year: int | None = None
    height_cm: float | None = None
    weight_kg: float | None = None
    sex: AthleteSex | None = None
    experience: AthleteExperience | None = None
    runs_per_week: int | None = None
    injuries: list[AthleteInjury] = Field(default_factory=list)
    weekly_minutes: float | None = None
    recent_distance_km: float | None = None
    recent_seconds: int | None = None
    recent_date: date_type | None = None
    updated_at: datetime | None = None


class AthleteDataResponse(BaseModel):
    # null until the athlete has answered the onboarding questions.
    athlete: AthleteDataOut | None


class NotificationSettings(BaseModel):
    reminder: bool
    checkin: bool
    weekly_summary: bool
    plan_changes: bool
    reminder_time: str


class UserSettingsOut(BaseModel):
    units: Literal["km", "mi"]
    theme: Literal["auto", "carta", "grafite", "notte"]
    language: Literal["it"]
    haptics: bool
    notifications: NotificationSettings
    display_name: str | None = None


_HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"


class NotificationSettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reminder: bool | None = None
    checkin: bool | None = None
    weekly_summary: bool | None = None
    plan_changes: bool | None = None
    reminder_time: str | None = Field(default=None, pattern=_HHMM)


class UserSettingsPatch(BaseModel):
    """`PATCH /settings`: only the fields sent change; `notifications` merges per key."""

    model_config = ConfigDict(extra="forbid")

    units: Literal["km", "mi"] | None = None
    theme: Literal["auto", "carta", "grafite", "notte"] | None = None
    language: Literal["it"] | None = None
    haptics: bool | None = None
    notifications: NotificationSettingsPatch | None = None
    display_name: str | None = None

    @field_validator("display_name")
    @classmethod
    def trim_display_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not 1 <= len(value) <= 80:
            raise ValueError("Il nome deve contenere da 1 a 80 caratteri.")
        return value


_HeartRateBound = Annotated[int, Field(strict=True, ge=1, le=250)]
_PaceBound = Annotated[int, Field(strict=True, ge=1, le=3600)] | Annotated[
    float, Field(strict=True, ge=1, le=3600, allow_inf_nan=False)
]


class ZoneSettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hr_upper_bpm: list[_HeartRateBound] | None = Field(default=None, min_length=4, max_length=4)
    pace_upper_sec_per_km: list[_PaceBound] | None = Field(default=None, min_length=4, max_length=4)

    @field_validator("hr_upper_bpm")
    @classmethod
    def increasing_hr(cls, bounds: list[int] | None) -> list[int] | None:
        if bounds is not None and any(a >= b for a, b in zip(bounds, bounds[1:])):
            raise ValueError("Le soglie FC devono essere strettamente crescenti.")
        return bounds

    @field_validator("pace_upper_sec_per_km")
    @classmethod
    def decreasing_pace(cls, bounds: list[int | float] | None) -> list[int | float] | None:
        if bounds is not None and any(a <= b for a, b in zip(bounds, bounds[1:])):
            raise ValueError("Le soglie di passo devono essere strettamente decrescenti.")
        return bounds


class ZoneSettingOut(BaseModel):
    mode: Literal["manual", "auto"]
    bounds: list[int] | None


class PaceZoneSettingOut(BaseModel):
    mode: Literal["manual", "auto"]
    bounds: list[int | float] | None


class ZoneSettingsOut(BaseModel):
    hr: ZoneSettingOut
    pace: PaceZoneSettingOut


class AccountExportProfile(BaseModel):
    user_id: str
    email: str | None


class AccountExportOut(BaseModel):
    schema_version: Literal[1] = 1
    exported_at: datetime
    profile: AccountExportProfile
    data: dict[str, Any]


class PersonalRecordOut(BaseModel):
    distance: float  # km: the run's recorded distance (target distance for a best effort)
    time_s: int
    date: date_type
    activity_id: int
    source: Literal["best_effort", "activity"]


class PersonalRecordsResponse(BaseModel):
    records: dict[Literal["5k", "10k", "half", "marathon"], PersonalRecordOut | None]


class ProfileStatsResponse(BaseModel):
    year: int
    km: float
    runs: int
    streak_weeks: int


class DeleteAccountRequest(BaseModel):
    # `extra="forbid"`: there is no field naming whose account -- it is always the caller's.
    model_config = ConfigDict(extra="forbid")

    confirm: str = Field(max_length=40)


class DeleteAccountResponse(BaseModel):
    deleted: bool
    rows_deleted: int
    tables: list[str]


class AccountErrorResponse(BaseModel):
    code: str
    category: str
    message: str
    details: list[str] = Field(default_factory=list)


class CreditBucketOut(BaseModel):
    used: int
    limit: int
    resets_at: datetime


class CreditsResponse(BaseModel):
    plan: CreditBucketOut
    edits: CreditBucketOut
    unlimited: bool


class QuotaErrorResponse(BaseModel):
    """HTTP 429 from the AI-guarded endpoints. `category`/`message`/`details` keep it
    readable by clients that only know `ErrorResponse`."""

    code: Literal["quota_finita"] = "quota_finita"
    kind: Literal["plan", "edits"]
    resets_at: datetime
    category: str = "rate_limited"
    message: str
    details: list[str] = Field(default_factory=list)


# ---- notifications (Web Push) ----------------------------------------------------------------


class PushKeysIn(BaseModel):
    p256dh: str = Field(min_length=80, max_length=120)
    auth: str = Field(min_length=20, max_length=32)


class PushSubscriptionIn(BaseModel):
    """What `PushSubscription.toJSON()` gives, plus a name for the device list."""

    endpoint: str = Field(min_length=12, max_length=2048)
    keys: PushKeysIn
    label: str | None = Field(default=None, max_length=60)


class PushDeviceOut(BaseModel):
    id: str
    label: str | None
    created_at: datetime
    last_success_at: datetime | None
    # SHA-256 of the endpoint: the browser finds its own row, the address stays here.
    endpoint_hash: str


class PushConfigOut(BaseModel):
    available: bool
    public_key: str | None
    devices: list[PushDeviceOut]


class PushTestIn(BaseModel):
    device_id: UUID | None = None


class PushTestOut(BaseModel):
    sent: int
    failed: int
    removed: int


class PushRemovedOut(BaseModel):
    removed: bool
