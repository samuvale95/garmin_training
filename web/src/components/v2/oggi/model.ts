/** Pure helpers behind the Oggi tab (W1-O): the session's phases for the relief chart and
 * the Fasi sheet, title split, readiness copy, the rule-based alternatives of the day
 * verdict, and small Italian formatters. No data fetching here: every number comes from
 * the caller's real data. */

import { formatDistanceNumber, formatPaceMinSec, sessionFallbackPaceSecPerKm, stepTypeLabel } from "@/lib/format";
import type { DisplayUnits } from "@/lib/settings";
import { effectiveSteps, effectiveTitle, sessionAnimationKind, sessionDistanceKm, sessionDurationMinutes, type DisplaySession } from "@/lib/sessionVisuals";
import { flattenSteps, isRepeatBlock, type BodySnapshot, type CheckInEffort, type DayVerdict, type SessionStep, type Step, type StepType, type TrainingSession } from "@/lib/types";

/* ---------------------------------------------------------------- phases */

export interface SessionPhase {
  /** "Riscaldamento", "Ripetuta 2", "Recupero". */
  label: string;
  minutes: number;
  /** Intensity on a 0.6–4.4 scale for the relief chart (higher = harder). */
  level: number;
  /** "4:40" or a word for unpaced steps ("libero", "jog", "fermo"). */
  pace: string;
  /** True when `pace` is a real target pace (min/km). */
  paced: boolean;
  /** The length as the program writes it: "2 km", "15 min", "8 volte". */
  measure: { value: string; unit: string };
  /** "/km", "/mi" or "/100 m": the unit of `pace`. */
  unit: string;
  note: string | null;
  type: StepType;
}

const avgPace = (s: Step) => (s.target_pace ? (s.target_pace.slower_sec_per_km + s.target_pace.faster_sec_per_km) / 2 : null);

function stepMinutes(step: Step, sport: string, fallbackPace: number): number {
  if (step.duration_type === "time") return step.duration_value;
  if (step.duration_type === "reps") return (step.duration_value * 3) / 60;
  if (sport === "swimming") return step.duration_value * 20;
  if (sport === "cycling") return step.duration_value * 2.4;
  return (step.duration_value * (avgPace(step) ?? fallbackPace)) / 60;
}

const isSwim = (sport: string) => sport === "swimming";

export const paceUnit = (sport: string, units: DisplayUnits = "km") => (isSwim(sport) ? "/100 m" : `/${units}`);

/** A target in seconds per km as shown: swimming stays in metres (per 100 m). */
export function paceFor(sport: string, secPerKm: number, units: DisplayUnits = "km"): string {
  return isSwim(sport) ? formatPaceMinSec(secPerKm / 10) : formatPaceMinSec(secPerKm, units);
}

/** A distance as a figure and its unit; swimming stays in metres. */
export function distanceFor(sport: string, km: number, units: DisplayUnits = "km"): { value: string; unit: string } {
  return isSwim(sport) ? { value: Math.round(km * 1000).toLocaleString("it-IT"), unit: "metri" } : { value: formatDistanceNumber(km, units), unit: units };
}

/** What one repeated block of work is called, when it is not a run. */
const WORK_WORD: Record<string, [one: string, many: string]> = {
  running: ["Corsa", "Ripetuta"],
  cycling: ["Pedalata", "Ripetuta"],
  swimming: ["Nuoto", "Ripetuta"],
  strength_training: ["Serie", "Serie"],
  calisthenics: ["Serie", "Serie"],
};

function stepMeasure(step: Step, sport: string, units: DisplayUnits): { value: string; unit: string } {
  if (step.duration_type === "distance") return distanceFor(sport, step.duration_value, units);
  return { value: num1(step.duration_value), unit: step.duration_type === "reps" ? "volte" : "min" };
}

/** Every step of the session in execution order (repeat blocks expanded), with its
 * duration, a relative intensity and the pace to show. */
export function sessionPhases(session: DisplaySession, units: DisplayUnits = "km"): SessionPhase[] {
  const steps: SessionStep[] = effectiveSteps(session);
  const flat = flattenSteps(steps);
  if (flat.length === 0) return [];
  const fallback = sessionFallbackPaceSecPerKm(steps);
  const paces = flat.map(avgPace).filter((p): p is number => p != null);
  const slowest = paces.length ? Math.max(...paces) : null;
  const fastest = paces.length ? Math.min(...paces) : null;
  const intervals = flat.filter((s) => s.type === "interval").length;
  let n = 0;
  return flat.map((step) => {
    const p = avgPace(step);
    let level: number;
    if (p != null && slowest != null && fastest != null && slowest - fastest > 5) {
      level = 1 + (3.4 * (slowest - p)) / (slowest - fastest);
    } else if (step.type === "interval") {
      level = intervals > 1 ? 3.4 : 1.6;
    } else if (step.type === "rest") {
      level = 0.6;
    } else {
      level = 1;
    }
    let label = stepTypeLabel(step.type);
    if (step.type === "interval") {
      n += 1;
      const [one, many] = WORK_WORD[session.sport] ?? ["Lavoro", "Ripetuta"];
      label = intervals > 1 ? `${many} ${n}` : one;
    }
    const word = step.type === "recovery" ? "jog" : step.type === "rest" ? "fermo" : "libero";
    return {
      label,
      minutes: Math.max(0.1, stepMinutes(step, session.sport, fallback)),
      level,
      pace: p != null ? paceFor(session.sport, p, units) : word,
      paced: p != null,
      measure: stepMeasure(step, session.sport, units),
      unit: paceUnit(session.sport, units),
      note: step.note ?? null,
      type: step.type,
    };
  });
}

/** The pace of the work part: average target of the interval steps, when they have one. */
export function mainPace(session: DisplaySession, units: DisplayUnits = "km"): string | null {
  const flat = flattenSteps(effectiveSteps(session));
  const paces = flat.filter((s) => s.type === "interval").map(avgPace).filter((p): p is number => p != null);
  if (paces.length === 0) return null;
  return paceFor(session.sport, paces.reduce((a, b) => a + b, 0) / paces.length, units);
}

/** The pace band of the work part ("4:35–4:45"), as seconds per km. */
export function mainBand(session: DisplaySession): { slow: number; fast: number } | null {
  const flat = flattenSteps(effectiveSteps(session)).filter((s) => s.type === "interval" && s.target_pace);
  if (flat.length === 0) return null;
  return {
    slow: Math.max(...flat.map((s) => s.target_pace!.slower_sec_per_km)),
    fast: Math.min(...flat.map((s) => s.target_pace!.faster_sec_per_km)),
  };
}

export function hasRepeats(session: DisplaySession): boolean {
  const steps = effectiveSteps(session);
  return steps.some(isRepeatBlock) || flattenSteps(steps).filter((s) => s.type === "interval").length > 1;
}

/** "Soglia 3×2 km" → ["Soglia", "3×2 km"]: the poster title of the mock-up, first words
 * in ink and the numbers in the accent. Titles without a number stay on one line. */
export function splitTitle(title: string): [string, string | null] {
  const m = /^(.*?\S)\s+(\d.*)$/.exec(title.trim());
  return m ? [m[1], m[2]] : [title.trim(), null];
}

/* ---------------------------------------------------------------- formatting */

export const num1 = (v: number) => v.toLocaleString("it-IT", { maximumFractionDigits: 1 });

/** "57′" / "1 h 35′" -- the mock-up writes durations with a prime. */
export function primeMinutes(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m}′`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${String(r).padStart(2, "0")}′`;
}

/** The same duration in words, for Oggi: "57 min", "1 h 35 min", "2 h". */
export const minutesText = (minutes: number) => primeMinutes(minutes).replace("′", " min");

const capital = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function longDate(key: string): string {
  const [y, mo, d] = key.split("-").map(Number);
  return capital(new Date(y, mo - 1, d).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" }));
}

export function weekdayName(key: string): string {
  const [y, mo, d] = key.split("-").map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString("it-IT", { weekday: "long" });
}

export function firstName(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first ? capital(first) : null;
}

export function sessionFigures(session: DisplaySession, units: DisplayUnits = "km") {
  // Without steps or a declared minimum the duration would be a made-up default: a
  // workout that only exists in the Garmin calendar has a title and nothing else.
  const sized = effectiveSteps(session).length > 0 || !!session.min_duration_minutes;
  const minutes = sized ? Math.round(sessionDurationMinutes(session)) : 0;
  const km = sessionDistanceKm(session);
  return { minutes, km, pace: mainPace(session, units), repeats: hasRepeats(session), title: effectiveTitle(session), animation: sessionAnimationKind(session) };
}

/** "fino a lunedì" from the reset timestamp of a credit bucket. */
export function resetLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `fino a ${d.toLocaleDateString("it-IT", { weekday: "long" })}`;
}

/* ---------------------------------------------------------------- readiness */

export interface ReadinessCopy {
  score: number | null;
  title: string;
  detail: string;
  low: boolean;
}

const VERDICT_TITLE: Record<DayVerdict["state"], string> = {
  pronto: "Pronto per spingere",
  cauto: "Meglio andarci piano",
  scarico: "Oggi il corpo è scarico",
  sconosciuto: "Prontezza non disponibile",
};

function sleepText(body: BodySnapshot | null | undefined): string | null {
  const m = body?.sleep?.total_minutes;
  if (m == null) return null;
  return `sonno ${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, "0")}′`;
}

function hrvText(body: BodySnapshot | null | undefined): string | null {
  const v = body?.hrv_last_night_ms;
  if (v == null) return null;
  const norm = body?.hrv_norm;
  if (norm && norm.has_personal_norm) {
    if (v > norm.normal_max) return `HRV ${Math.round(v)} ms sopra la media`;
    if (v < norm.normal_min) return `HRV ${Math.round(v)} ms sotto la tua media`;
    return `HRV ${Math.round(v)} ms nella media`;
  }
  return `HRV ${Math.round(v)} ms`;
}

/** The readiness card: Garmin's score in the ring, the verdict as the title, and the
 * figures behind it (the verdict's own signals first, else HRV and sleep). */
export function readinessCopy(body: BodySnapshot | null | undefined, verdict: DayVerdict | null | undefined): ReadinessCopy {
  const score = body?.readiness_score != null ? Math.round(body.readiness_score) : null;
  const state = verdict?.has_data ? verdict.state : score == null ? "sconosciuto" : score >= 60 ? "pronto" : score >= 35 ? "cauto" : "scarico";
  const signals = (verdict?.signals ?? []).filter((s) => s.severity !== "info").map((s) => s.label);
  const figures = [hrvText(body), sleepText(body)].filter(Boolean) as string[];
  let detail = signals.length ? signals.slice(0, 2).join(", ") : figures.join(", ");
  if (!detail) {
    detail = score == null
      ? (body?.garmin_connected ?? verdict?.garmin_connected) === false
        ? "Collega Garmin per vedere la prontezza basata sui dati della notte."
        : "Nessun dato della notte dall’orologio."
      : body?.readiness_message ?? "";
  }
  const capitalised = detail ? detail[0].toUpperCase() + detail.slice(1) : detail;
  return { score, title: VERDICT_TITLE[state], detail: capitalised, low: state === "cauto" || state === "scarico" };
}

/* ---------------------------------------------------------------- day alternatives */

/** Drop one repetition: the "tienila, ma più morbida" edit (same rule as /body/stato). */
export function softenSession(session: TrainingSession): TrainingSession {
  const steps: SessionStep[] = [];
  let dropped = false;
  for (const item of session.steps) {
    if (!dropped && isRepeatBlock(item) && item.reps > 2) {
      steps.push({ ...item, reps: item.reps - 1 });
      dropped = true;
      continue;
    }
    steps.push(item);
  }
  // A lighter version of the full session is what gets shown, not the short one.
  if (dropped) return { ...session, steps, is_short_active: false };
  const lastEffort = [...session.steps].reverse().find((item) => !isRepeatBlock(item) && item.type === "interval");
  if (!lastEffort) return session;
  return { ...session, steps: session.steps.filter((item) => item !== lastEffort), is_short_active: false };
}

const EASY_TITLE: Record<string, string> = {
  running: "Fondo facile",
  cycling: "Pedalata facile",
  swimming: "Nuotata facile",
  strength_training: "Forza leggera",
};

export function easySession(session: TrainingSession): TrainingSession {
  return {
    ...session,
    title: EASY_TITLE[session.sport] ?? "Seduta leggera",
    description: `al posto di "${session.title}", giornata storta`,
    steps: [{ type: "interval", duration_type: "time", duration_value: 40 }],
    is_short_active: false,
  };
}

/* ---------------------------------------------------------------- check-in */

export const EFFORTS: readonly CheckInEffort[] = ["facile", "giusta", "dura", "troppo"];

export const PAIN_AREAS = [
  ["piede", "Piede"],
  ["caviglia", "Caviglia"],
  ["polpaccio", "Polpaccio"],
  ["stinco", "Stinco"],
  ["ginocchio", "Ginocchio"],
  ["coscia", "Coscia"],
  ["anca", "Anca"],
  ["schiena", "Schiena"],
  ["altro", "Altro"],
] as const;
