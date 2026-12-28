import type { DisplayUnits } from "./settings";
import { flattenSteps, isRepeatBlock } from "./types";
import type { HrvPoint, PaceTarget, SessionStep, SleepPhases, Step, StepType } from "./types";

// ---- Italian number words --------------------------------------------------------------
// The design spells out small counts in headlines ("Sei differenze", "Settimana
// trentatré") rather than using digits -- covers the ranges we actually hit (week
// numbers 1-53, diff/deletion counts, typically well under 100).

const UNITS = [
  "zero", "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove",
  "dieci", "undici", "dodici", "tredici", "quattordici", "quindici", "sedici",
  "diciassette", "diciotto", "diciannove",
];
const TENS = ["", "", "venti", "trenta", "quaranta", "cinquanta", "sessanta", "settanta", "ottanta", "novanta"];

export function numberToItalianWords(n: number): string {
  if (n < 0 || !Number.isInteger(n) || n >= 100) return String(n);
  if (n < 20) return UNITS[n];
  const tensDigit = Math.floor(n / 10);
  const unit = n % 10;
  let tensWord = TENS[tensDigit];
  if (unit === 0) return tensWord;
  // "venti" + "uno"/"otto" elides the tens word's final vowel: "ventuno", "ventotto".
  if (unit === 1 || unit === 8) tensWord = tensWord.slice(0, -1);
  const unitWord = unit === 3 ? "tré" : UNITS[unit];
  return tensWord + unitWord;
}

export function capitalize(s: string): string {
  return s.length > 0 ? s[0].toUpperCase() + s.slice(1) : s;
}

// ---- dates ------------------------------------------------------------------------------

function parseSafeDate(dateStr: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return new Date(`${dateStr}T00:00:00`);
  }
  return new Date(dateStr);
}

/** "mar 11" -- weekday abbreviation + day number, the format the design uses on
 * every session/date row (screens 04, 05, 09). */
export function formatShortDate(dateStr: string): string {
  const d = parseSafeDate(dateStr);
  const weekday = d.toLocaleDateString("it-IT", { weekday: "short" }).replace(".", "");
  return `${weekday} ${d.getDate()}`;
}

export function formatWeekday(dateStr: string): string {
  return parseSafeDate(dateStr).toLocaleDateString("it-IT", { weekday: "long" });
}

/** Minutes since `isoTimestamp`, floored at 0. A plain (non-component) function, so
 * the render-purity lint rule doesn't flag its `Date.now()` call the way it would if
 * it were written directly in a component body. */
export function minutesAgo(isoTimestamp: string): number {
  return Math.max(0, Math.round((Date.now() - new Date(isoTimestamp).getTime()) / 60_000));
}

/** "1'46″" -- minutes/seconds, the format the design uses for a sync job's duration. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}'${String(seconds).padStart(2, "0")}″`;
}

// ---- pace / step formatting -------------------------------------------------------------

const KM_PER_MILE = 1.609344;
const MAX_DISTANCE_DECIMALS = 2;

export function toDisplayDistance(km: number, units: DisplayUnits = "km"): number {
  return units === "mi" ? km / KM_PER_MILE : km;
}

export function toKilometers(distance: number, units: DisplayUnits = "km"): number {
  return units === "mi" ? distance * KM_PER_MILE : distance;
}

export function toDisplayPace(secondsPerKm: number, units: DisplayUnits = "km"): number {
  return units === "mi" ? secondsPerKm * KM_PER_MILE : secondsPerKm;
}

export function formatDistanceNumber(km: number, units: DisplayUnits = "km", digits = 1): string {
  return toDisplayDistance(km, units).toLocaleString("it-IT", { maximumFractionDigits: Math.min(digits, MAX_DISTANCE_DECIMALS) });
}

export function formatDistanceInput(km: number, units: DisplayUnits): string {
  return toDisplayDistance(km, units).toLocaleString("en-US", { maximumFractionDigits: MAX_DISTANCE_DECIMALS, useGrouping: false });
}

export function formatDistance(km: number, units: DisplayUnits = "km", digits = 1): string {
  return `${formatDistanceNumber(km, units, digits)} ${units}`;
}

/** Pace in minutes and seconds, rounded once before splitting. */
export function formatPaceMinSec(secondsPerKm: number, units: DisplayUnits = "km"): string {
  const total = Math.round(toDisplayPace(secondsPerKm, units));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Parses a pace in the displayed unit into seconds/km, retaining the fraction
 * needed for a whole second per mile to round-trip.
 *
 * Accepts "4:40", plus two spellings that are easier on a phone's numeric keypad:
 * "4.40" (the ":" key is a keypress away there) and a bare "5" for a round 5:00.
 * Deliberately stricter than that on the seconds: "4:4" is rejected rather than
 * silently read as 4:04 or 4:40, since only the typist knows which was meant.
 * Mirrors `_parse_pace_token` in training_plan/parser.py, which reads the same
 * M:SS out of the plan file. */
export function parsePaceMinSec(input: string, units: DisplayUnits = "km"): number | null {
  const match = /^(\d{1,2})(?:[:.'](\d{2}))?$/.exec(input.trim());
  if (!match) return null;
  const seconds = Number(match[2] ?? "0");
  if (seconds > 59) return null;
  const total = Number(match[1]) * 60 + seconds;
  return total > 0 ? toDisplayDistance(total, units) : null;
}

/** "4:24/km" -- a single (not ranged) pace, the format screen 17 uses for an actual
 * (Strava-reported) pace rather than a planned range. */
export function formatPaceValue(secondsPerKm: number, units: DisplayUnits = "km"): string {
  return `${formatPaceMinSec(secondsPerKm, units)}/${units}`;
}

/** "4:20-4:10" -- slower bound first, matching how the design always presents a
 * pace range (and the on-disk YAML convention `formatPace` in planYaml.ts mirrors). */
export function formatPaceRange(target: PaceTarget, units: DisplayUnits = "km"): string {
  return `${formatPaceMinSec(target.slower_sec_per_km, units)}-${formatPaceMinSec(target.faster_sec_per_km, units)}`;
}

export function formatDistanceValue(km: number, units: DisplayUnits = "km"): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : formatDistance(km, units, units === "mi" ? 2 : 1);
}

const STEP_LABELS_IT: Record<StepType, string> = {
  warmup: "Riscaldamento",
  cooldown: "Defaticamento",
  interval: "Ripetuta",
  recovery: "Recupero",
  rest: "Riposo",
};

/** What each step type actually does on the watch -- shown in the step editor, since
 * the choice is not cosmetic and picking "Riposo" where "Recupero" was meant is
 * exactly how a jogged recovery turns into two minutes of standing still. */
const STEP_HINTS_IT: Record<StepType, string> = {
  warmup: "Apre la seduta. Escluso dalle statistiche delle ripetute.",
  cooldown: "Chiude la seduta. Escluso dalle statistiche delle ripetute.",
  interval: "Il tratto di lavoro.",
  recovery: "Recupero in movimento: dagli un passo target per correre piano.",
  rest: "Pausa da fermo. Il tempo scorre comunque.",
};

export function stepTypeLabel(type: StepType): string {
  if (!type) return "Passo";
  return STEP_LABELS_IT[type] ?? type;
}

export function stepTypeHint(type: StepType): string {
  return STEP_HINTS_IT[type] ?? "";
}

/** The two "not the work step" types, which pair with an interval inside a block and
 * are rendered as its "rec ..." rather than as a row of their own. */
function isRecoveryLike(step: Step): boolean {
  return step.type === "recovery" || step.type === "rest";
}

function sameStep(a: Step, b: Step): boolean {
  if (a.type !== b.type) return false;
  if (a.duration_type !== b.duration_type || a.duration_value !== b.duration_value) return false;
  if (!a.target_pace !== !b.target_pace) return false;
  if (a.target_pace && b.target_pace) {
    return (
      a.target_pace.slower_sec_per_km === b.target_pace.slower_sec_per_km &&
      a.target_pace.faster_sec_per_km === b.target_pace.faster_sec_per_km
    );
  }
  return true;
}

export interface StepGroup {
  /** The type of the group's leading step -- what the row is called and coloured by. */
  kind: StepType;
  reps: number;
  /** The group's leading step: the work step of a block, or the lone step itself. */
  step: Step;
  /** The recovery/rest paired with `step`, shown as its "rec ..." instead of a row. */
  recovery: Step | null;
  /** Anything else in a block beyond that pair -- rare, but a block may hold any steps. */
  extra: Step[];
  /** Index in the session's step list this group came from, for React keys. */
  startIndex: number;
}

/** One display row per repeat block or standalone step.
 *
 * A `RepeatBlock` maps straight onto a group, reps and all -- that is the whole point
 * of carrying blocks end to end. Plain steps are still folded together by the old
 * look-alike heuristic (six identical `interval 1km` + `recovery 400m` pairs become
 * one `reps: 6` row), because that is what a workout written before blocks existed --
 * or authored flat in Garmin Connect -- still looks like. */
export function groupSteps(items: SessionStep[]): StepGroup[] {
  const groups: StepGroup[] = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i];

    if (isRepeatBlock(item)) {
      const [lead, ...rest] = item.steps;
      if (lead) {
        const recovery = rest[0] && isRecoveryLike(rest[0]) ? rest[0] : null;
        groups.push({
          kind: lead.type,
          reps: item.reps,
          step: lead,
          recovery,
          extra: recovery ? rest.slice(1) : rest,
          startIndex: i,
        });
      }
      i += 1;
      continue;
    }

    if (item.type !== "interval") {
      groups.push({ kind: item.type, reps: 1, step: item, recovery: null, extra: [], startIndex: i });
      i += 1;
      continue;
    }

    // A run of plain steps: look ahead for identical interval(+recovery) repeats.
    const next = items[i + 1];
    const recovery = next && !isRepeatBlock(next) && isRecoveryLike(next) ? next : null;
    const stride = recovery ? 2 : 1;
    let reps = 1;
    let j = i + stride;
    while (j < items.length) {
      const candidate = items[j];
      const candidateRecovery = items[j + 1];
      if (isRepeatBlock(candidate) || candidate.type !== "interval" || !sameStep(candidate, item)) break;
      if (recovery && !(candidateRecovery && !isRepeatBlock(candidateRecovery) && sameStep(candidateRecovery, recovery))) break;
      reps += 1;
      j += stride;
    }
    groups.push({ kind: "interval", reps, step: item, recovery, extra: [], startIndex: i });
    i = j;
  }
  return groups;
}

/** The distance a group stands for in total: every step it holds, once per repetition
 * (time-based steps contributing their pace-estimated distance, see `stepDistanceKm`).
 * `fallbackPace` comes from the whole session, not the group, so the per-row numbers
 * add up to the session total the detail screen shows above them. */
export function groupDistanceKm(group: StepGroup, fallbackPace?: number): number {
  const perRep = [group.step, ...(group.recovery ? [group.recovery] : []), ...group.extra].reduce(
    (sum, step) => sum + stepDistanceKm(step, fallbackPace),
    0
  );
  return group.reps * perRep;
}

/** How long a step lasts, in its own unit: "1000 m", "15 min" or "6 ripetizioni". */
export function stepDurationLabel(step: Step, units: DisplayUnits = "km"): string {
  if (step.duration_type === "reps") return `${step.duration_value} ${step.duration_value === 1 ? "ripetizione" : "ripetizioni"}`;
  if (step.duration_type === "distance") return formatDistanceValue(step.duration_value, units);
  return formatStepMinutes(step.duration_value);
}

/** Step minutes as people say them: "45 s", "1 min 30 s", "8 min". */
function formatStepMinutes(minutes: number): string {
  const total = Math.round(minutes * 60);
  const m = Math.floor(total / 60);
  const sec = total % 60;
  if (m === 0) return `${sec} s`;
  return sec ? `${m} min ${sec} s` : `${m} min`;
}

/** One line per exercise of a circuit (trazioni, dip, piegamenti…), each carrying the
 * rest that follows it. Null for a plain interval + recovery repeat, which reads better
 * as the one-line "6 × 1 km" row. */
export function circuitRows(group: StepGroup, units: DisplayUnits = "km"): { label: string; detail: string }[] | null {
  const steps = [group.step, ...(group.recovery ? [group.recovery] : []), ...group.extra];
  const work = steps.filter((s) => !isRecoveryLike(s));
  if (work.length < 2 && !steps.some((s) => s.exercise)) return null;
  const rows: { label: string; detail: string }[] = [];
  steps.forEach((s) => {
    if (isRecoveryLike(s)) {
      const rest = `${stepTypeLabel(s.type).toLowerCase()} ${stepDurationLabel(s, units)}`;
      const last = rows[rows.length - 1];
      if (last) last.detail = [last.detail, rest].filter(Boolean).join(" · ");
      else rows.push({ label: stepTypeLabel(s.type), detail: stepDurationLabel(s, units) });
      return;
    }
    const extras = [s.target_pace ? formatPaceRange(s.target_pace, units) : "", stepTargetsLabel(s), s.exercise && s.note ? s.note : ""];
    rows.push({
      label: stepName(s) ?? stepTypeLabel(s.type),
      detail: [stepDurationLabel(s, units), ...extras].filter(Boolean).join(" · "),
    });
  });
  return rows;
}

/** A catalogue exercise as a readable name: "PULL_UP" -> "Pull up". The Italian name
 * for the common ones, the Garmin name tidied up for the rest. */
const EXERCISE_IT: Record<string, string> = {
  PULL_UP: "Trazioni", CHIN_UP: "Trazioni presa supina", CLOSE_GRIP_CHIN_UP: "Trazioni presa stretta",
  BAND_ASSISTED_PULL_UP: "Trazioni con elastico", MUSCLE_UP: "Muscle up", PUSH_UP: "Piegamenti",
  DIAMOND_PUSH_UP: "Piegamenti diamante", PIKE_PUSH_UP: "Piegamenti pike", HANDSTAND_PUSH_UP: "Piegamenti in verticale",
  BODY_WEIGHT_DIP: "Dip alle parallele", RING_DIP: "Dip agli anelli", BENCH_DIP: "Dip alla panca",
  INVERTED_ROW: "Australian row", AIR_SQUAT: "Squat", JUMP_SQUAT: "Squat saltato", LUNGE: "Affondi",
  PLANK: "Plank", SIDE_PLANK: "Plank laterale", BURPEE: "Burpee", MOUNTAIN_CLIMBER: "Mountain climber",
  L_SIT: "L-sit", HANGING_LEG_RAISE: "Sollevamento gambe alla sbarra", HANGING_KNEE_RAISE: "Sollevamento ginocchia alla sbarra",
  GLUTE_BRIDGE: "Ponte glutei", CALF_RAISE: "Polpacci", JUMPING_JACKS: "Jumping jack", HOLLOW_ROCK: "Hollow rock",
};
export function exerciseLabel(exercise: string): string {
  const name = exercise.includes("/") ? exercise.split("/")[1] : exercise;
  if (EXERCISE_IT[name]) return EXERCISE_IT[name];
  const words = name.toLowerCase().split("_").filter(Boolean).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const STROKE_IT: Record<string, string> = {
  any_stroke: "stile a scelta", backstroke: "dorso", breaststroke: "rana", drill: "tecnica",
  fly: "farfalla", free: "stile libero", individual_medley: "misti", mixed: "misto",
};
const EQUIPMENT_IT: Record<string, string> = {
  fins: "pinne", kickboard: "tavoletta", paddles: "palette", pull_buoy: "pull buoy", snorkel: "boccaglio",
};
const band = (r: { low: number; high: number }, unit: string) => `${Math.round(r.low)}–${Math.round(r.high)} ${unit}`;

/** Watts, heart rate, cadence, stroke and equipment of a step, in reading order:
 * "220–240 W · 85–95 rpm", "stile libero · pull buoy". */
export function stepTargetsLabel(step: Step): string {
  return [
    step.target_power ? band(step.target_power, "W") : null,
    step.target_hr ? band(step.target_hr, "bpm") : null,
    step.target_cadence ? band(step.target_cadence, "rpm") : null,
    step.stroke ? STROKE_IT[step.stroke] ?? step.stroke : null,
    step.equipment ? EQUIPMENT_IT[step.equipment] ?? step.equipment : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What a step is called on screen: its exercise, else its note. */
function stepName(step: Step): string | null {
  return step.exercise ? exerciseLabel(step.exercise) : step.note ?? null;
}

/** Label ("6 × 1000 m") and detail ("4:20-4:10 · rec 2 min a 6:30-6:00") for a step
 * group, matching the two-line row the session-detail screen uses. */
export function stepGroupParts(group: StepGroup, units: DisplayUnits = "km"): { label: string; detail: string } {
  const { step, reps, recovery, extra, kind } = group;
  const times = reps > 1 ? `${reps} × ` : "";

  if (kind === "interval") {
    const pace = [step.target_pace ? formatPaceRange(step.target_pace, units) : "", stepTargetsLabel(step)].filter(Boolean).join(" · ");
    // The recovery's own pace is spelled out too: it is the difference between a
    // jogged recovery and standing still, and the only place the plan says which.
    const rec = recovery
      ? `${stepTypeLabel(recovery.type).toLowerCase()} ${stepDurationLabel(recovery, units)}${recovery.target_pace ? ` a ${formatPaceRange(recovery.target_pace, units)}` : ""}${recovery.note ? ` (${recovery.note})` : ""}`
      : "";
    const rest = extra.map((s) => `${stepTypeLabel(s.type).toLowerCase()} ${stepDurationLabel(s, units)}${s.note ? ` (${s.note})` : ""}`);
    const name = stepName(step);
    const label = name ? `${times}${name}` : `${times}${stepDurationLabel(step, units)}`;
    // When the label is a name (an exercise or the step's note) the amount goes in the
    // detail ("6 ripetizioni · pausa 1,5 min", "100 m · recupero 1 min"): otherwise a
    // noted step like "Allungo: 100 m in progressione" would lose its distance.
    const amount = name ? stepDurationLabel(step, units) : "";
    return {
      label,
      detail: [amount, pace, rec, ...rest].filter(Boolean).join(" · "),
    };
  }

  const targets = stepTargetsLabel(step);
  const pace = step.target_pace ? formatPaceRange(step.target_pace, units) : targets || "libero";
  const name = stepName(step);
  const label = name ? `${times}${name}` : `${times}${stepTypeLabel(kind)}`;
  return { label, detail: `${stepDurationLabel(step, units)} · ${pace}` };
}

/** One line per group: "6 × 1000 m  4:20-4:10 · rec 400 m", "15 min · libero". */
export function stepGroupLine(group: StepGroup, units: DisplayUnits = "km"): string {
  const { label, detail } = stepGroupParts(group, units);
  return detail ? `${label}  ${detail}` : label;
}

/** Compact arrow-joined summary for diff/deletion cards: "WU 15' → 6×1km @4:20-4:10 → CD 10'". */
export function planStepsSummary(steps: SessionStep[], units: DisplayUnits = "km"): string {
  const abbrev: Partial<Record<StepType, string>> = { warmup: "WU", cooldown: "CD", recovery: "rec", rest: "rip" };
  const compact = (step: Step) =>
    step.duration_type === "reps"
      ? `${step.duration_value} ${step.exercise ? exerciseLabel(step.exercise).toLowerCase() : "rip"}`
      : step.duration_type === "distance"
        ? formatDistanceValue(step.duration_value, units).replace(" ", "")
        : `${step.duration_value}'`;

  return groupSteps(steps)
    .map((group) => {
      const { step, reps, kind } = group;
      if (kind === "interval") {
        const pace = step.target_pace ? ` @${formatPaceRange(step.target_pace, units)}` : "";
        return `${reps > 1 ? `${reps}×` : ""}${compact(step)}${pace}`;
      }
      return `${reps > 1 ? `${reps}×` : ""}${abbrev[kind] ?? kind} ${compact(step)}`;
    })
    .join(" → ");
}

/** Stand-in pace for a time-based step that names none and sits in a session that
 * names none either. 6:00/km: an unhurried running pace, chosen because the steps
 * that go unpaced in practice are warmups, cooldowns and jogged recoveries. */
export const DEFAULT_EASY_PACE_SEC_PER_KM = 360;

function avgPaceSecPerKm(target: PaceTarget): number {
  return (target.slower_sec_per_km + target.faster_sec_per_km) / 2;
}

/** The pace to assume for the steps of `steps` that carry no target of their own:
 * the slowest one the session *does* name. The unpaced steps are the easy parts of
 * a session, so the session's slowest named pace is the closest honest proxy --
 * borrowing the interval pace would turn a 15-minute warmup into 3.7 km. Falls back
 * to `DEFAULT_EASY_PACE_SEC_PER_KM` for a session with no pace anywhere. */
export function sessionFallbackPaceSecPerKm(steps: SessionStep[]): number {
  const paces = flattenSteps(steps)
    .map((s) => (s.target_pace ? avgPaceSecPerKm(s.target_pace) : null))
    .filter((p): p is number => p != null);
  return paces.length > 0 ? Math.max(...paces) : DEFAULT_EASY_PACE_SEC_PER_KM;
}

/** Best-effort km-equivalent of a single step, for screens that show a per-step
 * distance even for time-based warmup/cooldown steps -- derived from the step's own
 * pace target when present (no new backend data needed), and from `fallbackPace`
 * when absent.
 *
 * The fallback matters: a time-based step with no pace used to count as 0 km, which
 * silently understated every total built on top of this -- the weekly km on Oggi and
 * Settimana, the "previsto" bars on Carico -- for anyone who writes "riscaldamento:
 * 15 min" without a target, which is how most plans are written. An estimate the
 * screens label as planned volume is right; a zero is wrong.
 *
 * `rest` is the one step that really is 0 km: it is time spent standing still. */
export function stepDistanceKm(step: Step, fallbackPace = DEFAULT_EASY_PACE_SEC_PER_KM): number {
  if (step.duration_type === "distance") return step.duration_value;
  if (step.type === "rest" || step.duration_type === "reps") return 0;
  const secPerKm = step.target_pace ? avgPaceSecPerKm(step.target_pace) : fallbackPace;
  return (step.duration_value * 60) / secPerKm;
}

/** "oggi" / "domani" / a weekday name, relative to `today` -- the eyebrow label the
 * design puts on a preview of an upcoming session (today's hero card, body-conflict). */
export function relativeDayLabel(dateStr: string, today: Date): string {
  const target = new Date(dateStr);
  const diffDays = Math.round((target.setHours(0, 0, 0, 0) - new Date(today).setHours(0, 0, 0, 0)) / 86_400_000);
  if (diffDays === 0) return "oggi";
  if (diffDays === 1) return "domani";
  return parseSafeDate(dateStr).toLocaleDateString("it-IT", { weekday: "long" });
}

/** "mercoledì 11 agosto" -- full weekday + day + month, for hero/preview cards. */
export function formatFullDate(dateStr: string): string {
  return parseSafeDate(dateStr).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
}

/** "13:20" -- from an ISO timestamp, the format the fuel screens use for a logged
 * meal's time (screens 23, 28). */
export function formatClockTime(isoTimestamp: string): string {
  return new Date(isoTimestamp).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

/** "1h24" / "48 min" -- a duration in minutes, written the way a night of sleep or a
 * session is actually said out loud. Under an hour it stays in minutes: "0h48" is a
 * clock reading, not a length of time. */
export function formatMinutes(minutes: number): string {
  // Rounded before splitting, or 119.6 reads «1h60».
  const whole = Math.round(minutes);
  if (whole < 60) return `${whole} min`;
  return `${Math.floor(whole / 60)}h${String(whole % 60).padStart(2, "0")}`;
}

/** "L" / "M" -- the single-letter weekday initial the HRV bar chart labels its seven
 * nights with. Taken from the locale rather than a hand-written array so it stays
 * right if the app is ever read in another one. */
export function weekdayInitial(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("it-IT", { weekday: "short" }).charAt(0).toUpperCase();
}

/** "4:24/km" from seconds per km, or an em dash. Same format as `formatPaceValue`,
 * but tolerant of the nulls the technique read is full of. */
export function formatPaceOrDash(secPerKm: number | null | undefined, units: DisplayUnits = "km"): string {
  return secPerKm == null ? "—" : formatPaceValue(secPerKm, units);
}

// ---- body-insight captions ----------------------------------------------------------------
// Small qualitative labels derived client-side from thresholds -- the same pattern the
// body screens already used for readiness ("Pronto a lavorare" vs "Vacci piano oggi"),
// applied to the other body-conflict/come-stai metrics so they read the same way.

export function stressCaption(level: number | null): string | null {
  if (level == null) return null;
  if (level < 25) return "notte calma";
  if (level < 50) return "nella norma";
  return "sopra la norma";
}

export function hrvCaption(current: number | null, sevenDay: HrvPoint[]): string | null {
  if (current == null) return null;
  const values = sevenDay.map((p) => p.value_ms).filter((v): v is number => v != null);
  if (values.length < 2) return null;
  const baseline = values.reduce((sum, v) => sum + v, 0) / values.length;
  return current < baseline * 0.9 ? "sotto la norma" : current > baseline * 1.1 ? "sopra la norma" : "nella tua norma";
}

export function sleepCaption(sleep: SleepPhases | null): string | null {
  if (!sleep || sleep.total_minutes == null) return null;
  if (sleep.total_minutes < 360) return "frammentato";
  if (sleep.awake_minutes != null && sleep.awake_minutes > 40) return "frammentato";
  return "regolare";
}

/** One-line "what's actually in this session" note for the week view's day cards --
 * pace/duration/recovery pulled straight from the plan's own steps, replacing the
 * generic category label ("Ripetute") the day card used to fall back to. */
export function sessionDetailLine(session: {
  steps?: SessionStep[];
  description?: string | null;
  is_short_active?: boolean;
  short_variant?: { title?: string | null; description?: string | null; steps?: SessionStep[] } | null;
}, units: DisplayUnits = "km"): string {
  const steps =
    session.is_short_active && session.short_variant?.steps && session.short_variant.steps.length > 0
      ? session.short_variant.steps
      : (session.steps ?? []);
  const description =
    session.is_short_active && session.short_variant?.description
      ? session.short_variant.description
      : (session.description ?? "");
  const groups = groupSteps(steps).filter((g) => g.kind !== "warmup" && g.kind !== "cooldown");
  if (groups.length > 0) return groups.map((group) => stepGroupLine(group, units)).join(" · ");
  return description;
}
