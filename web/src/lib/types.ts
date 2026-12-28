// Mirrors training_plan/api/schemas.py field-for-field. Keep in sync by hand until/
// unless the backend starts generating an OpenAPI client.

export type Sport = "running" | "cycling" | "swimming" | "strength_training" | "calisthenics" | "other";
export type StepType = "warmup" | "interval" | "recovery" | "rest" | "cooldown";
export type DurationType = "time" | "distance" | "reps";

export interface PaceTarget {
  slower_sec_per_km: number;
  faster_sec_per_km: number;
}

export interface Step {
  type: StepType;
  duration_type: DurationType;
  duration_value: number;
  target_pace?: PaceTarget | null;
  note?: string | null;
  /** Garmin catalogue exercise ("PULL_UP" or "CATEGORY/NAME"), for strength steps. */
  exercise?: string | null;
  /** Bike and heart-rate targets: watts, bpm, rpm. */
  target_power?: TargetRange | null;
  target_hr?: TargetRange | null;
  target_cadence?: TargetRange | null;
  /** Swimming: Garmin stroke and equipment keys ("free", "pull_buoy"). */
  stroke?: string | null;
  equipment?: string | null;
}

export interface TargetRange {
  low: number;
  high: number;
}

/** A group of steps repeated `reps` times -- Garmin's own repeat group, kept as a
 * structure end to end (see `training_plan.models.RepeatBlock`) rather than expanded
 * into look-alike steps. One level deep: `steps` never holds another block. */
export interface RepeatBlock {
  reps: number;
  steps: Step[];
}

/** What a session's `steps` may hold: plain steps, repeat blocks, or a mix. */
export type SessionStep = Step | RepeatBlock;

export interface ShortVariant {
  title: string;
  description?: string | null;
  steps: SessionStep[];
}

export function isRepeatBlock(item: SessionStep): item is RepeatBlock {
  return "reps" in item;
}

/** Every step in execution order, with blocks expanded -- for the consumers that only
 * want totals (distance rings, planned summaries) and not the grouping. Mirrors
 * `training_plan.models.flatten_steps`; the steps are shared, not copied. */
export function flattenSteps(steps: SessionStep[]): Step[] {
  return steps.flatMap((item) =>
    isRepeatBlock(item) ? Array.from({ length: item.reps }, () => item.steps).flat() : [item]
  );
}

/** The race a plan is written for. Optional everywhere: `goal` is null for the many
 * plans that state none, and every screen that reads it renders without it.
 *
 * `phase` and `days_to_race` are computed server-side from `race_date` (see
 * `models.race_phase`) rather than here -- one implementation, so a countdown and a
 * phase label can never disagree between two screens. */
export interface RaceGoal {
  race_date: string; // YYYY-MM-DD
  distance_km: number;
  elevation_gain_m?: number | null;
  name: string | null;
  target_time_seconds: number | null;
  // Both derived from `race_date` server-side, so a goal built in the client has
  // neither. The countdown is recomputed locally anyway (`raceGoal.ts`), and every
  // screen renders without the phase label.
  phase?: "base" | "costruzione" | "picco" | "scarico" | "gara passata";
  days_to_race?: number;
}

export interface TrainingSession {
  date: string; // YYYY-MM-DD
  sport: Sport;
  title: string;
  description?: string | null;
  steps: SessionStep[];
  /** The stored steps could not be read: `steps` is empty and this says so. */
  warning?: string | null;
  /** Set on sessions stored in the plan; absent on a session parsed from a file or
   * proposed by `/coach/plan` before it is added. */
  id?: string;
  /** `import` from a YAML file, `manual` made in the app, `ai` written by the plan. */
  origin?: "import" | "manual" | "ai";
  /** The user created, edited or moved it: the AI leaves it alone. */
  locked?: boolean;
  /** The plan this session belongs to (default: "default"). */
  plan_id?: string;
  priority?: "key" | "flexible" | "normal" | "optional" | null;
  min_duration_minutes?: number | null;
  /** Swimming: the pool in metres (25, 50); unset means 25 on Garmin. */
  pool_length_m?: number | null;
  short_variant?: ShortVariant | null;
  is_short_active?: boolean;
}

export interface PlanSummary {
  id: string;
  name: string;
  sports: string[];
  is_active: boolean;
  sessions_count: number;
  goal?: RaceGoal | null;
  imported_at: string;
}

export interface PlanListResponse {
  plans: PlanSummary[];
  active_plan_ids: string[];
}

export interface ScheduledWorkout {
  scheduled_workout_id: number;
  workout_id: number;
  date: string;
  sport: string;
  title: string;
  /** Set on the calendar entry Passo holds for one of the user's sessions. */
  passo_session_id?: string | null;
}

/** What a Garmin calendar action did to a Passo session: the database changed first;
 * `garmin_pending` says Garmin has yet to confirm, and `warning` what to say about it. */
export interface PassoOutcome {
  passo_session_id?: string | null;
  garmin_pending?: boolean;
  warning?: string | null;
}

export interface CompletedActivity {
  activity_id: number;
  date: string;
  sport: string;
  title: string;
  distance_km: number | null;
  duration_min: number | null;
}

export interface ChangedSession {
  session: TrainingSession;
  workout: ScheduledWorkout;
  local_hash: string;
  remote_hash: string;
}

export interface PlanDiff {
  to_create: TrainingSession[];
  already_present: TrainingSession[];
  extra_on_garmin: ScheduledWorkout[];
  changed: ChangedSession[];
  content_checked: boolean;
  /** Workouts Passo sent to the watch whose session is gone from the database. */
  to_remove: ScheduledWorkout[];
}

export interface SyncItemResult {
  date: string;
  sport: string;
  title: string;
  kind: "create" | "replace" | "remove";
  status: "pending" | "ok" | "failed";
  error?: string | null;
}

export interface SyncJobStatus {
  job_id: string;
  total: number;
  completed: number;
  status: "running" | "done" | "cancelled" | "failed";
  cancel_requested: boolean;
  items: SyncItemResult[];
  failure?: string | null;
  failure_category?: "auth_failed" | "rate_limited" | "integration_unavailable" | "read_only" | "sync_running" | "server_error" | null;
}

export interface GarminStatus {
  connected: boolean;
  cooldown_active: boolean;
  retry_after_seconds: number;
  reason?: string | null;
  session_expires_in_days: number | null;
  needs_reconnect?: boolean;
  last_push_at?: string | null;
}

export interface DeviceInfo {
  device_name: string | null;
  last_synced_at: string | null;
}

export interface DeleteResult extends PassoOutcome {
  workout: ScheduledWorkout;
  success: boolean;
  error?: string | null;
}

export interface RescheduleResult extends PassoOutcome {
  workout: ScheduledWorkout;
  success: boolean;
  error?: string | null;
}

export interface SleepPhases {
  deep_minutes: number | null;
  light_minutes: number | null;
  rem_minutes: number | null;
  awake_minutes: number | null;
  total_minutes: number | null;
  /** Garmin's own 0-100 sleep score and the word next to it. A composite of the phases
   * plus movement and respiration, so it can disagree with them -- both are shown. */
  score: number | null;
  score_label: string | null;
}

export interface HrvPoint {
  date: string;
  value_ms: number | null;
}

/** One input behind Garmin's readiness score, with the weight it carried. The answer
 * to "64 out of what, made of what". */
export interface ReadinessFactor {
  key: string;
  label: string;
  percent: number | null;
  verdict: string | null;
}

export interface BiometricNorm {
  mean: number;
  sd: number;
  normal_min: number;
  normal_max: number;
  sample_count: number;
  has_personal_norm: boolean;
}

export interface BodySnapshot {
  date: string;
  garmin_connected?: boolean;
  has_overnight_data: boolean;
  readiness_score: number | null;
  /** Already decoded into Italian by `garmin_labels.py` -- Garmin sends a lookup key
   * (`MOD_RT_LOW_SS_GOOD`), and anything undecodable arrives as null rather than as an
   * identifier to print. */
  readiness_message: string | null;
  readiness_level: string | null;
  readiness_factors: ReadinessFactor[];
  sleep: SleepPhases | null;
  hrv_last_night_ms: number | null;
  hrv_seven_day: HrvPoint[];
  resting_heart_rate: number | null;
  resting_heart_rate_delta: number | null;
  battery_percent: number | null;
  stress_level: number | null;
  rhr_norm?: BiometricNorm | null;
  hrv_norm?: BiometricNorm | null;
  overnight_reliability?: "affidabile" | "parziale" | "assente";
  overnight_reliability_note?: string | null;
}

export interface WeeklyLoad {
  week_start: string;
  completed_load: number | null;
  in_progress: boolean;
}

export interface LoadSnapshot {
  weeks: WeeklyLoad[];
  acute_chronic_ratio: number | null;
  vo2max: number | null;
}

export interface FormStatus {
  key: string;
  label: string;
  caption: string;
  color: string;
}

export interface FitnessFatiguePoint {
  date: string;
  ctl: number;
  atl: number;
  tsb: number;
  load: number;
  status: FormStatus;
  is_projection?: boolean;
}

export interface RaceTaperingAssessment {
  race_date: string;
  race_name: string;
  days_to_race: number;
  projected_ctl: number;
  projected_atl: number;
  projected_tsb: number;
  status: FormStatus;
  verdict: string;
  advice: string;
}

export interface FitnessFatigueData {
  current: FitnessFatiguePoint;
  history: FitnessFatiguePoint[];
  projection: FitnessFatiguePoint[];
  race_assessment?: RaceTaperingAssessment | null;
}

// ---- Aerobic Efficiency & Cardiac Decoupling ----

export interface EFPoint {
  date: string;
  activity_id: number;
  ef: number;
  avg_hr: number;
  avg_pace_min_km: number;
  duration_min: number;
  distance_km: number;
  decoupling_pct: number | null;
}

export interface EFTrend {
  current_ef: number;
  ef_4w_ago: number;
  change_pct: number;
  slope: number;
  classification: "miglioramento" | "stabile" | "calo";
}

export interface AerobicFinding {
  key: string;
  headline: string;
  measured: string;
  evidence: string;
  standard?: string | null;
  action?: string | null;
  severity: string;
}

export interface AerobicEfficiencyData {
  trend: EFTrend | null;
  history: EFPoint[];
  findings: AerobicFinding[];
}

// ---- Race Prediction & Goal Confidence ----

export interface ReferenceEffort {
  activity_id: number;
  date: string;
  title: string;
  distance_km: number;
  duration_min: number;
  pace_min_km: number;
  avg_hr?: number | null;
}

export interface PredictionFactor {
  key: string;
  label: string;
  detail: string;
  severity: "ok" | "attenzione" | "sconosciuto";
}

export interface GoalAdherence {
  sessions_planned: number;
  sessions_done: number;
  session_pct?: number | null;
  km_planned?: number | null;
  km_done: number;
  volume_pct?: number | null;
}

export interface GoalRisk {
  level: "basso" | "moderato" | "alto" | "sconosciuto";
  acwr?: number | null;
  readiness_recent?: number | null;
  readiness_previous?: number | null;
  ramp_pct?: number | null;
  signals: PredictionFactor[];
}

export type GoalBand = "avanti" | "in_linea" | "ambizioso" | "fuori_portata";

/** Goal confidence (`training_plan/race_prediction.py`): a band and its three inputs,
 * each computed on its own -- never a percentage. `band` is null without a target time
 * or without a recent effort to predict from (`status` says which). */
export interface RacePredictionData {
  status: "valutato" | "senza_tempo_obiettivo" | "dati_insufficienti";
  predicted_time_seconds?: number | null;
  predicted_time_formatted?: string | null;
  /** Both set when runs and VO₂max disagree by more than 5%: the prediction is a range. */
  predicted_low_formatted?: string | null;
  predicted_high_formatted?: string | null;
  predicted_pace_formatted?: string | null;
  prediction_basis?: string | null;
  vo2max_time_formatted?: string | null;
  target_time_seconds?: number | null;
  target_time_formatted?: string | null;
  /** predicted − target: positive is slower than the target. */
  gap_seconds?: number | null;
  gap_formatted?: string | null;
  gap_pct?: number | null;
  band?: GoalBand | null;
  band_label?: string | null;
  band_lowered: boolean;
  softened: boolean;
  weeks_left: number;
  phase: string;
  headline: string;
  summary: string;
  adherence: GoalAdherence;
  risk: GoalRisk;
  reference_effort?: ReferenceEffort | null;
  longest_completed_km?: number | null;
  guide_longest_km?: number | null;
  factors: PredictionFactor[];
}

// ---- Zone Recalibration & LTHR ----

export interface ZoneBoundary {
  zone_number: number;
  name: string;
  hr_min: number;
  hr_max: number;
  pace_min_sec: number;
  pace_max_sec: number;
  hr_range_formatted: string;
  pace_range_formatted: string;
  description: string;
}

export interface SupportingWorkout {
  activity_id: number;
  date: string;
  title: string;
  distance_km: number;
  duration_min: number;
  avg_hr: number;
  avg_pace_sec_km: number;
  avg_pace_formatted: string;
  effort_type: string;
}

export interface ZoneRecalibrationData {
  status: "ricalibrazione_consigliata" | "migliorato" | "allineato" | "dati_insufficienti";
  status_label: string;
  status_color: string;
  headline: string;
  summary: string;
  advice: string;
  current_lthr?: number | null;
  estimated_lthr?: number | null;
  diff_lthr_bpm?: number | null;
  current_threshold_pace_sec?: number | null;
  estimated_threshold_pace_sec?: number | null;
  diff_pace_sec?: number | null;
  current_threshold_pace_formatted?: string | null;
  estimated_threshold_pace_formatted?: string | null;
  diff_pace_formatted?: string | null;
  zones: ZoneBoundary[];
  supporting_workouts: SupportingWorkout[];
}

// ---- Personal Correlations (Sleep / HRV vs Performance) ----

export interface CorrelationInsight {
  metric_x: string;
  metric_y: string;
  title: string;
  headline: string;
  finding: string;
  action: string;
  sample_size: number;
  correlation_r?: number | null;
  significance: "forte" | "moderata" | "preliminare" | "insufficiente";
  good_band_label: string;
  good_band_avg: string;
  bad_band_label: string;
  bad_band_avg: string;
  delta_pct?: number | null;
}

export interface PairedRun {
  date: string;
  title: string;
  sleep_hours?: number | null;
  hrv_ms?: number | null;
  pace_formatted: string;
  ef: number;
}

export interface PersonalCorrelationsData {
  status: "solido" | "preliminare" | "dati_insufficienti";
  status_label: string;
  status_color: string;
  headline: string;
  summary: string;
  total_paired_runs: number;
  insights: CorrelationInsight[];
  paired_runs: PairedRun[];
}

/** One comparison between the plan and the race, carrying both numbers -- "il più lungo
 * in programma è 24 km, per questa distanza se ne fanno almeno 30". */
export interface GoalObservation {
  key: string;
  label: string;
  detail: string;
  severity: "ok" | "attenzione" | "sconosciuto";
}

export interface GoalWeekVolume {
  week_start: string;
  km: number;
  sessions: number;
}

/** How the sessions already in the plan line up with the race, computed by
 * `training_plan/goal_fit.py` from the plan file alone. `longest_run_km` and
 * `peak_week_km` are null when the sessions carry no steps (a Garmin calendar), which
 * is a "I can't see that" and never a zero. */
export interface GoalFit {
  race_date: string;
  days_to_race: number;
  phase: string;
  alignment: "in linea" | "da guardare" | "non arriva" | "non valutabile";
  headline: string;
  observations: GoalObservation[];
  sessions_ahead: number;
  weeks_covered: number;
  last_session_date: string | null;
  longest_run_km: number | null;
  longest_run_date: string | null;
  longest_run_guide_km: number | null;
  peak_week_km: number | null;
  weekly_volume: GoalWeekVolume[];
  quality_sessions: number;
  sessions_without_detail: number;
}

/** One measurement that moved today's verdict, with the figure that did it. */
export interface DaySignal {
  key: string;
  label: string;
  detail: string;
  severity: "info" | "moderato" | "forte";
}

export interface DayAlternative {
  kind: "soften" | "reschedule" | "rest" | "easy";
  label: string;
  detail: string;
}

/** How the body reads this morning, and what that means for today's session.
 *
 * Everything here is computed by `training_plan/readiness.py` from thresholds the user
 * can check against their own watch -- see that module's docstring. `state` is
 * "sconosciuto" (and `has_data` false) whenever there is no overnight reading, which is
 * a blank, not a verdict. */
export interface DayVerdict {
  date: string;
  garmin_connected?: boolean;
  state: "pronto" | "cauto" | "scarico" | "sconosciuto";
  headline: string;
  signals: DaySignal[];
  session_title: string | null;
  session_demand: "riposo" | "facile" | "medio" | "duro" | null;
  action: "conferma" | "alleggerisci" | "sposta" | "riposa" | null;
  alternative: DayAlternative | null;
  phase: string | null;
  has_data: boolean;
}

export interface ConflictOption {
  kind: "reschedule" | "soften";
  label: string;
  detail: string;
}

export interface ConflictAssessment {
  has_conflict: boolean;
  signals: string[];
  options: ConflictOption[];
}

export interface StravaStatus {
  connected: boolean;
  needs_reconnect?: boolean;
  /** Strava only: last successful read, ISO 8601 UTC. */
  last_sync_at?: string | null;
  last_push_at?: string | null;
}

/** Name + avatar of a connected account, from /strava/athlete or /garmin/profile.
 * Both fields are optional on purpose: an account with no photo is normal. */
export interface AthleteProfile {
  name: string | null;
  image_url: string | null;
}

export interface StravaActivityMatch {
  matched: boolean;
  activity_id?: number | null;
  /** Sport family of the session it was looked up for. */
  family?: string | null;
  title?: string | null;
  distance_km?: number | null;
  duration_min?: number | null;
  avg_pace_sec_per_km?: number | null;
  planned_distance_km?: number | null;
  planned_pace_sec_per_km?: number | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  elevation_gain_m?: number | null;
  felt_note?: string | null;
  plan_note?: string | null;
  gear_id?: string | null;
  gear_name?: string | null;
}

export interface Shoe {
  id: string;
  name: string;
  distance_km: number;
  wear_percent: number;
  weeks_remaining: number | null;
  retired: boolean;
}

// ---- body metrics + fuelling (nutrition) --------------------------------------------------

/** Garmin's view of the user's body -- weight, height, age. Every field optional: a
 * missing Garmin session degrades to an empty object, never a 401 (see
 * `body_metrics_or_empty`). `source` says which of Garmin's two weights answered. */
export interface BodyMetrics {
  weight_kg: number | null;
  measured_on: string | null;
  source: "scale" | "profile" | null;
  height_cm: number | null;
  birth_date: string | null;
  gender: string | null;
}

export type SessionLoad = "riposo" | "facile" | "moderato" | "duro" | "molto_lungo";

/** What the day costs against what the targets provide. The figure that makes a
 * carbohydrate number checkable instead of something to take on faith. */
export interface EnergyCheck {
  need_kcal: number | null;
  resting_kcal: number | null;
  training_kcal: number;
  target_kcal: [number, number];
  /** True when the carbohydrate band was pulled down to fit the day's real cost. */
  trimmed: boolean;
}

export interface DayTarget {
  date: string;
  session_title: string | null;
  load: SessionLoad;
  duration_minutes: number | null;
  carb_g_per_kg: [number, number];
  protein_g_per_kg: [number, number];
  fat_g_per_kg: [number, number];
  carb_g: [number, number] | null;
  protein_g: [number, number] | null;
  fat_g: [number, number] | null;
  sport: string | null;
  energy: EnergyCheck | null;
}

export interface Portion {
  food: string;
  grams: number | null;
  note: string | null;
}

/** One meal of the day, with the share of the targets it carries and the food that
 * gets it there. */
export interface MealSlot {
  key: string;
  name: string;
  timing: string;
  carb_g: number;
  protein_g: number;
  portions: Portion[];
  note: string | null;
  /** "13:00": where the meal sits once the session has been placed in the day. */
  clock: string | null;
  /** The two meals that answer to the session. */
  role: "pre" | "post" | null;
}

/** When in the day the session happens -- a plan has dates, not times, so this is the
 * user's answer, and it moves the meals around the session, never the grams. */
export type SessionSlot = "mattina" | "mezzogiorno" | "pomeriggio" | "sera";

export interface DuringSession {
  carb_g_per_hour: [number, number];
  total_carb_g: [number, number];
  note: string;
}

export interface RecoveryWindow {
  carb_g: number;
  protein_g: number;
  note: string;
  portions: Portion[];
}

export interface FuelTargets {
  date: string;
  weight_kg: number | null;
  weight_source: "scale" | "profile" | "manual" | "reference" | null;
  today: DayTarget;
  tomorrow: DayTarget;
  advice: string;
  /** Today's numbers as actual plates. Empty only when there is no weight to size one by. */
  meals: MealSlot[];
  during: DuringSession | null;
  recovery: RecoveryWindow | null;
  // Fetched separately (/nutrition/narrative) -- always null on the targets response.
  narrative: string | null;
  /** Where the session was placed ("pomeriggio" -> "18:00"); both null on a rest day. */
  session_slot: SessionSlot | null;
  session_clock: string | null;
}

// ---- coach / technique ---------------------------------------------------------------

export type FormVerdict = "buono" | "nella norma" | "da lavorarci" | "da leggere";

/** One form measurement, the band it was read against, and what to do about it. */
export interface FormMetric {
  key: string;
  label: string;
  value: number;
  unit: string;
  display: string;
  verdict: FormVerdict;
  reference: string;
  meaning: string;
  cue: string | null;
}

export interface PacingRead {
  kind: "negativo" | "regolare" | "positivo";
  first_half_pace_sec_per_km: number | null;
  second_half_pace_sec_per_km: number | null;
  drift_percent: number | null;
  detail: string;
  verdict: FormVerdict;
}

// ---- the coach plan ------------------------------------------------------------------

/** A pace measured out of this athlete's own streams. `samples` matters: a pace from
 * four hundred samples and one from eighty thousand are not the same claim. */
export interface PaceEstimate {
  heart_rate: number;
  sec_per_km: number;
  slower_sec_per_km: number;
  faster_sec_per_km: number;
  samples: number;
}

export interface PaceProfile {
  easy: PaceEstimate | null;
  threshold: PaceEstimate | null;
}

/** One session to do, and the measurement that asked for it. */
export interface Prescription {
  key: string;
  title: string;
  rationale: string;
  expected: string;
  evidence: "misurato" | "ricerca" | "tuoi dati";
  heart_rate_cap: number | null;
  priority: number;
  session: TrainingSession;
}

/** The same distribution read against a neighbouring threshold -- the whole verdict
 * pivots on one number Garmin estimated, and this says how much that matters. */
export interface SensitivityRow {
  threshold_hr: number;
  aerobic_hr: number;
  is_estimate: boolean;
  easy_share: number;
  grey_share: number;
  hard_share: number;
}

export interface CoachPlan {
  zones: Zones | null;
  block: BlockDistribution | null;
  profile: PaceProfile | null;
  prescriptions: Prescription[];
  sensitivity: SensitivityRow[];
}

// ---- planned against executed --------------------------------------------------------

export interface Zones {
  threshold_hr: number;
  aerobic_hr: number;
  source: "garmin" | "stimato";
  describe: string;
}

export interface TimeInZone {
  easy_seconds: number;
  grey_seconds: number;
  hard_seconds: number;
}

export interface SessionExecution {
  activity_id: number;
  date: string;
  title: string;
  intent: string;
  zones: TimeInZone;
  /** null for anything the plan did not bill as easy -- a quality session above
   * threshold is the session working, not a discrepancy. */
  honoured: boolean | null;
  detail: string;
  hr_quality?: "alta" | "media" | "bassa" | null;
  spikes_repaired?: number;
}

/** One thing the data says, with the strength of the claim attached.
 *
 * `evidence` is what keeps the screen honest: a measurement, a population finding and a
 * correlation in one person's uncontrolled data must not be read in the same voice. */
export interface Finding {
  key: string;
  headline: string;
  measured: string;
  evidence: "misurato" | "ricerca" | "tuoi dati";
  standard: string | null;
  action: string | null;
  severity: "info" | "attenzione";
}

export interface BlockDistribution {
  sessions: number;
  from_date: string;
  to_date: string;
  zones: TimeInZone;
  easy_share: number;
  grey_share: number;
  hard_share: number;
  easy_planned: number;
  easy_honoured: number;
  findings: Finding[];
}

export interface ExecutionBlock {
  /** null when there is no lactate-threshold estimate to anchor zones on. */
  zones: Zones | null;
  block: BlockDistribution | null;
  sessions: SessionExecution[];
}

export interface TrendPoint {
  date: string;
  value: number;
}

export type TrendDirection = "in miglioramento" | "stabile" | "in peggioramento" | "cambiato";

/** One metric followed across recent sessions of the same sport. `direction` is
 * "cambiato" for a metric with no better direction (stride length, pedalling cadence):
 * the number moved and the app declines to say whether that is good news. */
export interface MetricTrend {
  key: string;
  label: string;
  unit: string;
  points: TrendPoint[];
  current: number;
  baseline: number;
  delta: number;
  delta_percent: number;
  direction: TrendDirection;
  detail: string;
}

export interface CoachTrend {
  sessions_read: number;
  trends: MetricTrend[];
}

export interface ActivityForm {
  activity_id: number;
  date: string;
  sport: string;
  title: string;
  distance_km: number | null;
  duration_min: number | null;
  average_pace_sec_per_km: number | null;
  average_heart_rate: number | null;
  metrics: FormMetric[];
  pacing: PacingRead | null;
  headline: string;
  focus: string | null;
  /** False when the watch recorded nothing readable -- the screen says so instead of
   * showing an empty analysis. */
  has_metrics: boolean;
}

export interface Narrative {
  text: string;
  source: "model" | "template";
}

export type FoodConfidence = "low" | "medium" | "high";

export interface FoodEntry {
  id: number;
  date: string;
  logged_at: string;
  // "text": typed out and read by the model -- an estimate like a photo's, not a number
  // the user stated (that is "manual", and arrives already `corrected`).
  source: "photo" | "manual" | "text";
  description: string | null;
  kcal: number | null;
  carb_g: number | null;
  protein_g: number | null;
  fat_g: number | null;
  confidence: FoodConfidence | null;
  corrected: boolean;
  // Multiple of the photographed/described plate actually eaten (0.5 = half, 2 = double).
  // The macros above already include it: they are always what was eaten.
  portion: number;
  // Relative to API_BASE_URL, e.g. "/nutrition/entry/12/photo" -- never a filesystem path.
  image_url: string | null;
}

export interface DayTotals {
  kcal: number;
  carb_g: number;
  protein_g: number;
  fat_g: number;
  entries: number;
}

export interface FoodDay {
  date: string;
  entries: FoodEntry[];
  totals: DayTotals;
}

export interface DayTotalsForDate extends DayTotals {
  date: string;
}

export interface FoodHistory {
  days: DayTotalsForDate[];
}

/** Every entry over a window, newest first -- what the meal diary reads. */
export interface FoodEntries {
  entries: FoodEntry[];
}

export interface NutritionConfig {
  configured: boolean;
  text_model: string;
  vision_model: string;
  photo_upload_enabled: boolean;
}

export interface ExternalWorkout {
  workout_id: number;
  title: string;
  date: string;
  /** The entry is also a Passo session: confirming changes the plan too. */
  passo_session_id?: string;
  /** False for a workout Passo created; absent when every entry listed is the user's own. */
  external?: boolean;
}

export interface ApiErrorBody {
  code?: string;
  workouts?: ExternalWorkout[];
  category: "validation_failed" | "auth_failed" | "rate_limited" | "mfa_required" | "server_error" | "integration_unavailable" | "strava_not_connected" | "read_only" | "sync_running" | "external_workout" | "passo_session";
  message: string;
  details: string[];
  retry_after_seconds?: number | null;
}

// ---- the athlete's level -------------------------------------------------------------

export interface LevelCriterion {
  key: string;
  label: string;
  measured: number;
  required: number;
  unit: string;
  met: boolean;
}

/** Computed from the history, never chosen; it only goes up. `effective_level` is one
 * lower during `pausa` and `ripresa`: what loads and warnings are sized for. */
export interface AthleteLevel {
  level: 1 | 2 | 3;
  level_name: string;
  level_meaning: string;
  effective_level: number;
  state: "attivo" | "pausa" | "ripresa";
  current: LevelCriterion[];
  next: LevelCriterion[];
  missing: string[];
  adaptation_mode: "automatico" | "proposta";
  adaptation_mode_is_default: boolean;
}

// ---- the generated plan -------------------------------------------------------------------

/** One week of the skeleton to the goal: computed by the server from the history, the
 * level and the goal, never by the model. */
export interface SkeletonWeek {
  monday: string;
  phase: string;
  target_minutes: number;
  long_run_minutes: number;
  quality_sessions: number;
  running_days: number;
  lighter: boolean;
  reason: string;
}

export interface GeneratedWeek {
  skeleton: SkeletonWeek;
  first_day: string;
  last_day: string;
  target_minutes: number;
  reason: string;
}

export interface GeneratePlanResult {
  /** "ai" when the model's plan passed every check, "regole" when the fallback wrote it. */
  source: "ai" | "regole";
  attempts: number;
  start: string;
  end: string;
  weeks: GeneratedWeek[];
  written: TrainingSession[];
  conflicts: { date: string; sport: string; title: string }[];
  fallback_reason: string | null;
  skeleton_regenerated: boolean;
}

// ---- check-in ---------------------------------------------------------------------------

export type CheckInEffort = "facile" | "giusta" | "dura" | "troppo";
export type CheckInBody = "bene" | "stanco" | "dolore";
export type PainArea = "piede" | "caviglia" | "polpaccio" | "stinco" | "ginocchio" | "coscia" | "anca" | "schiena" | "altro";

export interface CheckIn {
  date: string;
  effort: CheckInEffort | null;
  body: CheckInBody;
  pain_area: PainArea | null;
}

// ---- move warnings ------------------------------------------------------------------------

export interface MoveWarning {
  key: string;
  message: string;
  evidence: "ricerca" | "consenso" | "prudenza";
  dates: string[];
  fingerprint: string;
}

export interface MoveCheck {
  warnings: MoveWarning[];
  /** The same session made easier on the new day, when that clears every warning. */
  adapted: TrainingSession | null;
}

// ---- weekly summary -----------------------------------------------------------------------

export interface WeekSummary {
  monday: string;
  sunday: string;
  complete: boolean;
  planned_sessions: number;
  planned_minutes: number;
  /** null without a plan for the week: "no plan" is not "zero of zero". */
  planned_days_trained: number | null;
  planned_days: number;
  planned_sessions_done: number;
  done_sessions: number;
  done_minutes: number;
  days_trained: number;
  streak_weeks: number;
  checkin_days: number;
  efforts: Partial<Record<CheckInEffort, number>>;
  tired_days: string[];
  pain_days: { date: string; area: string | null }[];
  next_week: { monday: string; planned_sessions: number; planned_minutes: number; reason: string | null } | null;
  headline: string;
  highlights: string[];
  week_points: number;
  point_lines: string[];
  badges: string[];
  food_days: number;
  carb_short_days: string[];
}

// ---- progress ---------------------------------------------------------------------------

export interface PointLine {
  date: string;
  points: number;
  reason: string;
}

export interface Badge {
  key: string;
  title: string;
  description: string;
  earned: boolean;
  earned_on: string | null;
  progress: number;
  target: number;
}

export interface Progress {
  streak: number;
  tokens: number;
  max_tokens: number;
  week_points: number;
  week_lines: PointLine[];
  total_points: number;
  badges: Badge[];
  mascot: { state: "esultanza" | "corsa" | "riposo" | "attesa"; sentence: string };
  level: number;
  level_name: string;
}

// ---- plan adaptation ----------------------------------------------------------------------

export interface Adaptation {
  id: string;
  status: "pending" | "applied" | "undone" | "rejected" | "none" | "stale";
  day: string;
  events: { kind: string; day: string; message: string }[];
  changes: { date: string; before: string[]; after: string[]; reason: string }[];
  conflicts: string[];
  source: string | null;
}

export interface AdaptationResponse {
  adaptation: Adaptation | null;
  /** The calendar is about to run out and the next weeks are not written. */
  notice?: string | null;
}

// ---- nutrition compliance -----------------------------------------------------------------

export interface ComplianceLine {
  macro: "carb" | "protein" | "fat";
  status: "sotto" | "dentro" | "sopra";
  logged_g: number;
  target_g: [number, number];
  missing_g: number;
  message: string;
  /** Carbohydrate short before a hard or long day: the one line worth emphasising. */
  flagged: boolean;
}

export interface FuelStatus {
  date: string;
  totals: DayTotals;
  lines: ComplianceLine[];
}

// ---- stored activities and the day's energy ---------------------------------------------

export interface StoredActivity {
  activity_id: number;
  day: string;
  title: string;
  sport: string | null;
  family: string;
  label: string;
  start_time: string | null;
  minutes: number;
  distance_km: number | null;
  kcal: number;
  source: "garmin" | "strava" | "stima" | "manual";
  rpe?: number | null;
  notes?: string | null;
  /** The planned session this activity ticks off, as the server decided it. */
  plan_session_id?: string | null;
}

export interface ManualActivityIn {
  day: string;
  sport: string;
  title: string;
  duration_min: number;
  distance_km?: number | null;
  rpe?: number;
  notes?: string | null;
}

export interface CheckSessionRequest {
  session_id?: string | null;
  date: string;
  sport: string;
  title?: string;
  steps?: SessionStep[];
  priority?: "key" | "normal" | "flexible" | "optional" | null;
}

export type VariantPresetId =
  | "no_hills"
  | "treadmill"
  | "short_30m"
  | "heavy_legs"
  | "indoor_alt"
  | "low_impact";

export interface SessionVariantRequest {
  session_id?: string | null;
  session?: TrainingSession | null;
  instruction?: string;
  preset?: VariantPresetId | null;
}

export interface SessionVariantResponse {
  session: TrainingSession;
  reason: string;
  source: "ai" | "regole";
  warnings: MoveWarning[];
}

export interface DayEnergy {
  date: string;
  activities: Omit<StoredActivity, "activity_id" | "day">[];
  activities_kcal: number;
  garmin_total_kcal: number | null;
  garmin_active_kcal: number | null;
  garmin_bmr_kcal: number | null;
  steps: number | null;
  estimate_kcal: number;
  estimate_bmr_kcal: number;
  estimate_steps_kcal: number;
  spent_kcal: number;
  spent_source: "garmin" | "stima";
  intake_kcal: number;
  entries: number;
  training_day: boolean;
  missing_kcal: number | null;
  message: string;
  /** The same without numbers, for level 1. */
  words: string;
}

// ---- workout root-cause analysis -------------------------------------------------------

export interface StreamBreakpoint {
  time_sec: number;
  distance_km: number;
  kind: string;
  headline: string;
  detail: string;
  before_metrics: Record<string, string | number>;
  after_metrics: Record<string, string | number>;
}

export interface CausalFinding {
  key: string;
  category: "sensore" | "meccanica" | "pacing" | "metabolica" | "fisiologica" | "salita";
  confidence: "alta" | "media" | "ipotesi";
  evidence_badge: string;
  title: string;
  what_happened: string;
  why_it_happened: string;
  how_to_improve: string;
  supporting_metrics: { label: string; value: string }[];
}

export interface WorkoutSegment {
  label: string;
  start_km: number;
  end_km: number;
  duration_min: number;
  avg_pace_formatted: string;
  avg_pace_sec: number;
  avg_hr: number | null;
  avg_cadence: number | null;
  avg_stride_m: number | null;
  elevation_gain_m: number | null;
}

export interface RunLap {
  index: number;
  intensity: "active" | "rest" | "warmup" | "cooldown" | null;
  distance_m: number | null;
  duration_s: number;
  avg_pace_sec: number | null;
  avg_pace_formatted: string | null;
  avg_hr: number | null;
  max_hr: number | null;
}

export interface RunRepeat {
  n: number;
  distance_m: number | null;
  duration_s: number;
  avg_pace_sec: number | null;
  avg_pace_formatted: string | null;
  avg_hr: number | null;
  recovery_s: number | null;
  recovery_distance_m: number | null;
}

export interface HrZoneTime {
  zone: number;
  seconds: number;
  low_bpm: number | null;
  high_bpm: number | null;
}

export interface WorkoutAnalysis {
  activity_id: number;
  date: string;
  title: string;
  sport: string;
  duration_min: number;
  distance_km: number;
  avg_pace_formatted: string;
  avg_hr: number | null;
  verdict_status: "ottimo" | "da_rivedere" | "anomalia_rilevata";
  headline: string;
  summary_deterministic: string;
  coach_narrative: string | null;
  breakpoints: StreamBreakpoint[];
  findings: CausalFinding[];
  segments: WorkoutSegment[];
  mechanics_summary: Record<string, unknown>;
  vigilia_context: Record<string, unknown>;
  hr_reliability?: HrReliability | null;
  race_analysis?: RaceAnalysis | null;
  /** Garmin laps / active intervals / real seconds per HR zone; null or absent when unavailable. */
  laps?: RunLap[] | null;
  repeats?: RunRepeat[] | null;
  hr_time_in_zones?: HrZoneTime[] | null;
}

export interface HrReliability {
  verdict: "affidabile" | "dubbia" | "inaffidabile";
  unreliable_from_s: number | null;
  unreliable_from_km: number | null;
  locked_share: number;
  dropout_share: number;
  reasons: string[];
  hr_source: "chest_strap" | "wrist" | "unknown" | null;
  steps: {
    time_s: number;
    distance_km: number | null;
    hr_before: number;
    hr_after: number;
    cadence_after: number | null;
    pace_change_pct: number;
    locked_to_cadence: boolean;
  }[];
}

export type RaceSection =
  | "insights" | "halves" | "fade" | "splits_5k" | "consistency" | "decoupling"
  | "km_splits" | "mechanics" | "terrain" | "patterns";

export interface RaceSplit {
  pace_sec: number | null;
  pace: string;
  hr: number | null;
  cadence: number | null;
  stride_m: number | null;
  gain_m: number;
  vs_avg_pct: number | null;
}

export interface RaceAnalysis {
  level: 1 | 2 | 3;
  visible_sections: RaceSection[];
  is_marathon: boolean;
  distance_km: number;
  time: string;
  avg_pace: string;
  insights: { tone: "good" | "warn" | "bad" | "neutral"; title: string; text: string }[];
  halves: {
    first_time: string; second_time: string; first_pace: string; second_pace: string;
    difference_s: number; split_pct: number; kind: "negativo" | "pari" | "positivo" | "crollo";
  };
  splits_5k: (RaceSplit & { label: string; start_km: number; end_km: number; time: string })[];
  km_splits: (RaceSplit & { km: number; gap_pace: string })[];
  consistency: {
    cv_pct: number; rating: string; fastest_km: number; fastest_pace: string; slowest_km: number; slowest_pace: string;
  } | null;
  fade: { from_km: number; before_pace: string; after_pace: string; change_pct: number; kind: "muro" | "calo" | "tenuta" } | null;
  decoupling:
    | { available: true; pct: number; rating: string; hr_first: number; hr_second: number }
    | { available: false; reason: string };
  mechanics: {
    cadence_start: number; cadence_end: number; cadence_change_pct: number;
    stride_start_m: number; stride_end_m: number; stride_change_pct: number;
    speed_follows_cadence: number | null; speed_follows_stride: number | null;
  } | null;
  terrain: { gain_m: number; seconds_per_grade_pct: number | null; flat: boolean } | null;
  patterns: {
    stops: { km: number; seconds: number }[]; stopped_s: number;
    fast_kms: number[]; slow_kms: number[]; hr_follows_pace: number | null;
  };
}

// ---- v2 profile: athlete data, settings, records, stats, account, AI credits (D9) -----------

export type AthleteSex = "uomo" | "donna" | "non_dico";
export type AthleteExperience = "iniziato" | "1_3_anni" | "3_piu";
export type AthleteInjury = "caviglia_achille" | "ginocchio" | "polpaccio" | "anca_schiena" | "piede";

/** `PUT /profile/athlete` body: the onboarding answers, replaced as a whole. Every field
 * is optional; `runs_per_week` is 1-7, `birth_year` at least 10 years ago. */
export interface AthleteDataInput {
  birth_year?: number | null;
  height_cm?: number | null;
  weight_kg?: number | null;
  sex?: AthleteSex | null;
  experience?: AthleteExperience | null;
  runs_per_week?: number | null;
  injuries?: AthleteInjury[];
  weekly_minutes?: number | null;
  recent_distance_km?: number | null;
  recent_seconds?: number | null;
  recent_date?: string | null;
  /** The `updated_at` read before writing (null: no profile yet). The server answers 409
   * `profile_changed` when the profile has moved on since. */
  expected_updated_at?: string | null;
}

export interface AthleteData {
  birth_year: number | null;
  height_cm: number | null;
  weight_kg: number | null;
  sex: AthleteSex | null;
  experience: AthleteExperience | null;
  runs_per_week: number | null;
  injuries: AthleteInjury[];
  weekly_minutes: number | null;
  recent_distance_km: number | null;
  recent_seconds: number | null;
  recent_date: string | null;
  updated_at: string | null;
}

/** `GET/PUT /profile/athlete`. `athlete` is null until the onboarding was answered. */
export interface AthleteDataResponse {
  athlete: AthleteData | null;
}

export type UnitsSetting = "km" | "mi";
export type ThemeSetting = "auto" | "carta" | "grafite" | "notte";

export interface NotificationSettings {
  reminder: boolean;
  checkin: boolean;
  weekly_summary: boolean;
  plan_changes: boolean;
  /** "HH:MM", 24h. */
  reminder_time: string;
}

/** `GET /settings` (defaults when never saved). */
export interface UserSettings {
  units: UnitsSetting;
  theme: ThemeSetting;
  language: "it";
  haptics: boolean;
  notifications: NotificationSettings;
  /** The name typed by the user; null falls back to the connected account's one. */
  display_name?: string | null;
}

/** `PATCH /settings` body: only what changes; `notifications` merges per key. */
export interface UserSettingsPatch {
  units?: UnitsSetting;
  theme?: ThemeSetting;
  language?: "it";
  haptics?: boolean;
  notifications?: Partial<NotificationSettings>;
  display_name?: string | null;
}

export type RecordDistance = "5k" | "10k" | "half" | "marathon";

export interface PersonalRecord {
  /** km: the run's recorded distance (the exact target for a best effort). */
  distance: number;
  time_s: number;
  date: string;
  activity_id: number;
  /** `best_effort`: a split recorded by the source; `activity`: a whole run within ±3%. */
  source: "best_effort" | "activity";
}

/** `GET /profile/records`. */
export interface PersonalRecords {
  records: Record<RecordDistance, PersonalRecord | null>;
}

/** `GET /profile/stats`: running only, calendar year; streak of ISO weeks with a run. */
export interface ProfileStats {
  year: number;
  km: number;
  runs: number;
  streak_weeks: number;
}

export interface CreditBucket {
  used: number;
  limit: number;
  resets_at: string;
}

/** `GET /credits`. `plan`: custom AI plans per calendar month; `edits`: AI session edits
 * per ISO week. `unlimited` (admins): limits are shown but never enforced. */
export interface Credits {
  plan: CreditBucket;
  edits: CreditBucket;
  unlimited: boolean;
}

/** HTTP 429 body from `POST /plan/session-variant` (AI) and `POST /plan/drafts/{id}/generate`. */
export interface QuotaErrorBody extends ApiErrorBody {
  code: "quota_finita";
  kind: "plan" | "edits";
  resets_at: string;
}

/** `DELETE /account` body: the phrase must be exactly "ELIMINA". */
export interface DeleteAccountRequest {
  confirm: "ELIMINA";
}

export interface DeleteAccountResult {
  deleted: boolean;
  rows_deleted: number;
  tables: string[];
}

// ---- database-first: plan, drafts, review, availability, MCP tokens, zones, export ------
// Mirrors docs/DB_FIRST_SPEC.md. Shared by onboarding/Piano (package D) and settings (E).

/** `GET /plan` → `{plan: ServerPlan | null}`. The database is the only source. */
export interface ServerPlan {
  id?: string;
  name?: string;
  sports?: string[];
  is_active?: boolean;
  yaml_text?: string | null;
  sessions: TrainingSession[];
  filename?: string | null;
  imported_at?: string | null;
  goal?: RaceGoal | null;
}

export type DraftStatus = "draft" | "generating" | "ready" | "failed" | "active";
export type DraftSource = "ai" | "import";
export type DraftKind = "session" | "program";
/** Where the draft came from: a file in the app, an assistant over MCP, the in-app AI. */
export type DraftChannel = "yaml" | "mcp" | "ai";
export type DraftMode = "new" | "merge" | "replace";

export type ReviewIssue = { code: string; message: string; date?: string };

/** The `Review` of a draft (`POST /plan/drafts/{id}/validate`) or of a program activation. */
export interface DraftValidation {
  token: string;
  status: "compatible" | "conflict" | "insufficient_data";
  reviewed_on?: string;
  context_revision?: number;
  conflicts: Array<string | ReviewIssue>;
  warnings: Array<string | ReviewIssue>;
  missing_data: string[];
  /** Limits of the check itself: informational, nothing to accept. */
  notes?: string[];
  /** What `acknowledge_insufficient_data` accepts; empty when there is nothing to confirm. */
  confirmations?: ReviewIssue[];
  impact: {
    added: TrainingSession[];
    removed: TrainingSession[];
    preserved: TrainingSession[];
    programs: Array<{ id: string; name: string; is_active: boolean }>;
  };
}

export interface ProgramDraft {
  id: string;
  revision: number;
  status: DraftStatus;
  name: string;
  source: DraftSource;
  kind?: DraftKind;
  channel?: DraftChannel;
  mode: DraftMode;
  target_plan_id?: string | null;
  goal_id?: string | null;
  inputs: Record<string, unknown>;
  original_yaml?: string | null;
  sessions: TrainingSession[];
  skeleton?: unknown;
  validation?: DraftValidation | null;
  result?: { plan_id: string } | null;
  error?: string | { message: string; details?: unknown[] } | null;
  generation_result?: { source: string; start: string; end: string; fallback_reason: string | null } | null;
  created_at?: string;
  updated_at?: string;
}

/** `POST /plan/drafts`. An import carries `original_yaml` or `sessions`, never both. */
export interface DraftInput {
  name: string;
  source: DraftSource;
  kind?: DraftKind;
  mode?: DraftMode;
  target_plan_id?: string | null;
  goal_id?: string | null;
  inputs?: Record<string, unknown>;
  original_yaml?: string | null;
  sessions?: TrainingSession[];
  /** Makes a retried request return the draft already created. */
  request_id?: string;
}

export interface ActivationReceipt {
  draft_id: string;
  plan_id: string;
  sessions_count: number;
  status: "active";
}

/** `GET/PUT /plan/constraints`. Days are 0 = Monday. */
export interface Availability {
  revision: number;
  available_days: number[] | null;
  max_daily_minutes: number | null;
  max_sessions_per_day: number | null;
  /** Minutes on weekdays and weekends, and the day of the long run (0 = Monday). */
  weekday_minutes?: number | null;
  weekend_minutes?: number | null;
  long_run_day?: number | null;
}

export type McpScope = "read" | "write" | "activate";

export interface McpTokenMeta {
  id: string;
  label: string;
  scopes: McpScope[];
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}

/** The only answer that ever carries the plaintext token: keep it in component state. */
export interface McpTokenCreated extends McpTokenMeta {
  token: string;
  mcp_url: string;
}

export interface ZoneSetting {
  mode: "manual" | "auto";
  bounds: number[] | null;
}

export interface ZoneSettings {
  hr: ZoneSetting;
  pace: ZoneSetting;
}

/** `null` puts that family back to automatic; an omitted key is left alone. */
export interface ZoneSettingsPatch {
  hr_upper_bpm?: number[] | null;
  pace_upper_sec_per_km?: number[] | null;
}

export interface AccountExport {
  schema_version: 1;
  exported_at: string;
  profile: { user_id: string; email: string | null };
  data: Record<string, unknown>;
}
