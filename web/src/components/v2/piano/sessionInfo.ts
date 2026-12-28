import { flattenSteps, isRepeatBlock, type PaceTarget, type Step, type TrainingSession } from "@/lib/types";
import type { DisplayUnits } from "@/lib/settings";
import { toDisplayDistance, exerciseLabel, formatDistanceNumber, formatPaceRange, groupSteps, sessionFallbackPaceSecPerKm, stepDistanceKm, stepDurationLabel, stepTargetsLabel } from "@/lib/format";
import { toDateKey, weekBounds } from "@/lib/sessionVisuals";
import { classifySession, effectiveSteps, effectiveTitle, sessionDistanceKm, sessionDurationMinutes, type DisplaySession } from "@/lib/sessionVisuals";

/** Title keywords that name the workout better than the step-shape heuristic of
 * `classifySession` (a "Salite 8×45″" has repeats, but its glyph is the hill). */
const TITLE_KINDS: [RegExp, string][] = [
  [/salit/i, "salite"],
  [/soglia/i, "soglia"],
  [/progressiv/i, "progressivo"],
  [/fartlek/i, "fartlek"],
  [/\bgara\b/i, "gara"],
  [/allung/i, "allunghi"],
  [/\btest\b/i, "test"],
  [/recuper/i, "recupero"],
  [/mobilit/i, "mobilita"],
  [/\btempo\b/i, "tempo"],
  [/ripetut/i, "ripetute"],
  [/lung[oh]/i, "lungo"],
];

const KIND_GLYPH: Record<string, string> = {
  riposo: "riposo",
  ripetute: "ripetute",
  fondo_lento: "lento",
  forza: "forza",
  calisthenics: "forza",
  lungo: "lungo",
  bici: "bici",
  nuoto: "lento",
};

/** Glyph kind for `<WorkoutGlyph kind>`: title keyword first, then the session shape. */
export function glyphKind(session: DisplaySession | null): string {
  if (!session) return "riposo";
  const title = effectiveTitle(session);
  for (const [re, kind] of TITLE_KINDS) if (re.test(title)) return kind;
  return KIND_GLYPH[classifySession(session).kind] ?? "lento";
}

/** "45′" or, for the long ones, "16 km": the one number a day row carries (mock-up). */
export function sessionShortValue(session: DisplaySession, units: DisplayUnits = "km"): string {
  const km = sessionDistanceKm(session);
  if (km >= 15) return `${formatKm(km, units)} ${units}`;
  const min = Math.round(sessionDurationMinutes(session));
  return min > 0 ? `${min}′` : "";
}

/** The number only, in the chosen unit; the caller writes "km" or "mi". */
export function formatKm(km: number, units: DisplayUnits = "km"): string {
  const value = toDisplayDistance(km, units);
  return formatDistanceNumber(km, units, value >= 10 ? 0 : 1);
}

export function minutesLabel(min: number): string {
  if (min > 0 && min < 1) return `${Math.round(min * 60)} s`;
  const m = Math.round(min);
  if (m < 60) return `${m}′`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r}′` : `${h} h`;
}

const STEP_LABEL: Record<Step["type"], string> = {
  warmup: "Riscaldamento",
  interval: "Lavoro",
  recovery: "Recupero",
  rest: "Pausa",
  cooldown: "Defaticamento",
};

export interface Segment {
  label: string;
  kind: Step["type"];
  minutes: number;
  /** Mean target pace in s/km, null when the step has none. */
  pace: number | null;
  paceLabel: string | null;
}

/** Consecutive segments for the relief chart, with repetitions expanded. */
export function sessionSegments(session: DisplaySession, units: DisplayUnits = "km"): Segment[] {
  const effective = effectiveSteps(session);
  const steps = flattenSteps(effective);
  const isRun = session.sport === "running";
  const fallbackPace = sessionFallbackPaceSecPerKm(effective);
  const out: Segment[] = [];
  for (const s of steps) {
    const target = isRun ? s.target_pace : null;
    const pace = target ? (target.slower_sec_per_km + target.faster_sec_per_km) / 2 : null;
    const minutes = isRun && s.duration_type === "distance"
      ? (s.duration_value * (pace ?? fallbackPace)) / 60
      : sessionDurationMinutes({ ...session, steps: [s], is_short_active: false });
    const paceLabel = target ? detailPaceRange(target, units) : null;
    const label = s.note?.trim() || STEP_LABEL[s.type];
    const prev = out.at(-1);
    if (prev && prev.kind === s.type && prev.label === label && prev.paceLabel === paceLabel) {
      prev.minutes += minutes;
      continue;
    }
    out.push({ label, kind: s.type, minutes, pace, paceLabel });
  }
  return out.filter((s) => s.minutes > 0);
}

/** The last planned work pace, even when a recovery or cool-down follows it. */
export function finalPace(segments: Segment[]): string | null {
  return segments.findLast((seg) => seg.kind === "interval")?.paceLabel ?? null;
}

/** Split a longer title for emphasis using only the text of the effective title. */
export function heroLines(session: DisplaySession): [string, string] {
  const title = effectiveTitle(session).trim();
  const space = title.indexOf(" ");
  if (space > 0 && title.length > 12) return [title.slice(0, space), title.slice(space + 1)];
  return [title, ""];
}

function detailPaceRange(target: PaceTarget, units: DisplayUnits): string {
  return `${formatPaceRange(target, units).replace("-", "–")}/${units}`;
}

export function detailDistanceLabel(km: number, units: DisplayUnits = "km"): string {
  return formatDistanceNumber(km, units, 2);
}

/** `km` stays in kilometres (the components that show it convert); `mainPace` is text. */
export function sessionDetailMetrics(session: DisplaySession, units: DisplayUnits = "km") {
  const steps = effectiveSteps(session);
  const flat = flattenSteps(steps);
  const isRun = session.sport === "running";
  const isStrength = session.sport === "strength_training" || session.sport === "calisthenics";
  const estimateDistance = isRun && flat.some((step) => step.target_pace)
    && flat.some((step) => step.duration_type === "time" && step.type !== "rest");
  const fallback = estimateDistance ? sessionFallbackPaceSecPerKm(steps) : undefined;
  const distanceOf = (step: Step) => {
    if (isStrength) return 0;
    if (estimateDistance) return stepDistanceKm(step, fallback);
    return step.duration_type === "distance" ? step.duration_value : 0;
  };
  const distance = flat.reduce((sum, step) => sum + distanceOf(step), 0);
  const duration = flat.length || session.min_duration_minutes ? sessionDurationMinutes(session) : 0;
  const mainPace = isRun ? flat.find((step) => step.type === "interval")?.target_pace : null;
  return {
    minutes: duration,
    estimatedDuration: flat.some((step) => step.duration_type !== "time"),
    km: distance > 0 ? distance : null,
    estimatedDistance: estimateDistance,
    mainPace: mainPace ? detailPaceRange(mainPace, units) : null,
    phaseDistance: (members: Step[], reps: number) => {
      if (members.length === 1 && reps === 1 && members[0].duration_type === "distance") return 0;
      return reps * members.reduce((sum, step) => sum + distanceOf(step), 0);
    },
  };
}

interface PhaseStep {
  label: string;
  detail: string;
  pace: string | null;
}

export interface SessionPhase extends PhaseStep {
  kind: Step["type"];
  distance: number;
  steps: PhaseStep[];
}

function phaseStep(step: Step, isRun: boolean, units: DisplayUnits): PhaseStep {
  const name = step.exercise ? exerciseLabel(step.exercise) : step.note?.trim();
  return {
    label: name || STEP_LABEL[step.type],
    detail: [stepDurationLabel(step, units), stepTargetsLabel(step), step.exercise ? step.note?.trim() : null].filter(Boolean).join(" · "),
    pace: isRun && step.target_pace ? detailPaceRange(step.target_pace, units) : null,
  };
}

export function sessionPhases(session: DisplaySession, metrics = sessionDetailMetrics(session), units: DisplayUnits = "km"): SessionPhase[] {
  const steps = effectiveSteps(session);
  const isRun = session.sport === "running";
  return groupSteps(steps).flatMap<SessionPhase>((group) => {
    const { step, recovery, extra, kind, reps, startIndex } = group;
    const lead = phaseStep(step, isRun, units);
    const paired = recovery ? phaseStep(recovery, isRun, units) : null;
    const width = recovery ? 2 : 1;
    const original = steps[startIndex];
    if (!isRepeatBlock(original) && reps > 1) {
      // Older flat plans can repeat the same length and pace while changing instructions.
      const source = steps.slice(startIndex, startIndex + reps * width).filter((entry): entry is Step => !isRepeatBlock(entry));
      const presentation = JSON.stringify([lead, paired]);
      if (source.some((entry, i) => i % width === 0 && JSON.stringify([
        phaseStep(entry, isRun, units), recovery ? phaseStep(source[i + 1], isRun, units) : null,
      ]) !== presentation)) {
        return source.map((entry) => ({
          ...phaseStep(entry, isRun, units), kind: entry.type, distance: metrics.phaseDistance([entry], 1), steps: [],
        }));
      }
    }

    const members = [step, ...(recovery ? [recovery] : []), ...extra];
    const distance = metrics.phaseDistance(members, reps);
    if (extra.length > 0 || (reps > 1 && !!step.exercise)) {
      return [{ label: reps > 1 ? `${reps} giri` : "Blocco", detail: "", pace: null, kind, distance, steps: members.map((entry) => phaseStep(entry, isRun, units)) }];
    }

    const compact = kind === "interval" && reps > 1;
    const recoveryDetails = paired && recovery
      ? [STEP_LABEL[recovery.type], paired.detail, paired.pace, recovery.note?.trim()].filter(Boolean).join(" · ")
      : "";
    const detail = compact
      ? [step.note?.trim(), stepTargetsLabel(step), recoveryDetails].filter(Boolean).join(" · ")
      : [lead.detail, recoveryDetails].filter(Boolean).join(" · ");
    const label = compact
      ? `${reps} × ${stepDurationLabel(step, units)}`
      : reps > 1 ? `${reps} × ${lead.label}` : lead.label;
    return [{ label, detail, pace: lead.pace, kind, distance, steps: [] }];
  });
}

const SPORT_LABELS: Record<string, string> = { running: "Corsa", cycling: "Bici", swimming: "Nuoto", strength_training: "Forza", calisthenics: "Corpo libero", other: "Altro" };

export function sportLabel(sport: string): string {
  return SPORT_LABELS[sport] ?? "Allenamento";
}

const WEEKDAYS = ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
const WEEKDAYS_SHORT = ["DOM", "LUN", "MAR", "MER", "GIO", "VEN", "SAB"];
const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

export function dateOf(key: string): Date {
  return new Date(`${key}T12:00:00`);
}

export function weekdayName(key: string): string {
  return WEEKDAYS[dateOf(key).getDay()];
}

export function weekdayShort(key: string): string {
  return WEEKDAYS_SHORT[dateOf(key).getDay()];
}

/** "Venerdì 15". */
export function dayTitle(key: string): string {
  const d = dateOf(key);
  const name = WEEKDAYS[d.getDay()];
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${d.getDate()}`;
}

/** "11 – 17 maggio", "28 aprile – 4 maggio". */
export function weekRangeLabel(startKey: string, endKey: string): string {
  const a = dateOf(startKey);
  const b = dateOf(endKey);
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} – ${b.getDate()} ${MONTHS[b.getMonth()]}`;
  return `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]}`;
}

/** "14 giugno", "1° gennaio". */
export function dayMonth(key: string): string {
  const d = dateOf(key);
  return `${d.getDate() === 1 ? "1°" : d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Monday-based week index of `key` inside the plan's span: "Settimana 6 di 12". */
export function planWeekLabel(sessions: TrainingSession[], startKey: string): string | null {
  if (sessions.length === 0) return null;
  const dates = sessions.map((x) => x.date).sort();
  const monday = (k: string) => toDateKey(weekBounds(new Date(`${k}T12:00:00`)).start);
  const first = new Date(`${monday(dates[0])}T12:00:00`).getTime();
  const last = new Date(`${monday(dates.at(-1)!)}T12:00:00`).getTime();
  const cur = new Date(`${startKey}T12:00:00`).getTime();
  const week = 7 * 86_400_000;
  const total = Math.round((last - first) / week) + 1;
  const index = Math.round((cur - first) / week) + 1;
  if (index < 1 || index > total) return null;
  return `Settimana ${index} di ${total}`;
}

