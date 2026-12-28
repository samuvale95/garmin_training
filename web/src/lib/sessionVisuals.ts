import type { IllustrationName } from "@/components/Illustration";
import { sessionFallbackPaceSecPerKm, stepDistanceKm } from "./format";
import { flattenSteps, isRepeatBlock } from "./types";
import type { ScheduledWorkout, SessionStep, ShortVariant, Sport, TrainingSession } from "./types";

export type SessionKind = "riposo" | "ripetute" | "fondo_lento" | "forza" | "lungo" | "calisthenics" | "bici" | "nuoto";

type SessionAnimation = {
  label: string;
  sprite: "walk" | "stretch" | "recover" | "strength" | "bike" | "swim" | "easy" | "long" | "tempo" | "intervals" | "fartlek" | "race";
};

/** Each run type has its own strip: posture, stride and one piece of scenery. */
export const SESSION_ANIMATIONS = {
  fondo_lento: { label: "Corsa facile", sprite: "easy" },
  lungo: { label: "Lungo", sprite: "long" },
  soglia: { label: "Soglia / Tempo", sprite: "tempo" },
  ripetute: { label: "Ripetute", sprite: "intervals" },
  fartlek: { label: "Fartlek", sprite: "fartlek" },
  gara: { label: "Gara", sprite: "race" },
  recupero: { label: "Recupero", sprite: "stretch" },
  riposo: { label: "Riposo", sprite: "recover" },
  forza: { label: "Forza", sprite: "strength" },
  bici: { label: "Bici", sprite: "bike" },
  nuoto: { label: "Nuoto", sprite: "swim" },
  camminata: { label: "Camminata", sprite: "walk" },
} as const satisfies Record<string, SessionAnimation>;

export type SessionAnimationKind = keyof typeof SESSION_ANIMATIONS;

export function getSessionAnimation(kind: string | null | undefined): SessionAnimation {
  return kind && Object.hasOwn(SESSION_ANIMATIONS, kind)
    ? SESSION_ANIMATIONS[kind as SessionAnimationKind]
    : SESSION_ANIMATIONS.fondo_lento;
}

/** Also accepts the brief sport label and computed metrics carried by Oggi's view model. */
export function sessionAnimationKind(session: {
  sport: string;
  title: string;
  steps?: SessionStep[];
  is_short_active?: boolean;
  short_variant?: ShortVariant | null;
  repeats?: boolean;
  km?: number;
} | null): SessionAnimationKind {
  if (!session) return "riposo";
  const { sport, repeats, km } = session;
  const title = effectiveTitle(session);
  if (/^(strength_training|strength|forza|calisthenics)$/i.test(sport)) return "forza";
  if (/^(cycling|biking|bici|ciclismo)$/i.test(sport)) return "bici";
  if (/^(swimming|nuoto)$/i.test(sport)) return "nuoto";
  if (/^(walking|walk|hiking|camminata)$/i.test(sport) || /\b(camminat\w*|passeggiat\w*|walking)\b/i.test(title)) return "camminata";
  if (/^(rest|riposo)$/i.test(sport) || /\b(riposo|rest day)\b/i.test(title)) return "riposo";
  // Not a run: without a running figure to lie with, it is mobility or a day off.
  if (sport === "other") return /\b(mobilit\S*|yoga|stretching|pilates|allungament\w*)/i.test(title) ? "recupero" : "riposo";
  if (/\b(fartlek|variazioni)\b/i.test(title)) return "fartlek";
  if (/\b(passo|ritmo) (gara|maratona|mezza)\b/i.test(title)) return "soglia";
  if (/\b(gara|race|maratona|mezza maratona)\b/i.test(title)) return "gara";
  if (/\b(soglia|tempo run|tempo|threshold|progressiv\w*)\b/i.test(title)) return "soglia";
  if (/\b(ripetut\w*|intervall\w*|intervals?|allunghi|salite)\b/i.test(title)) return "ripetute";
  if (/\b(recupero|recovery|rigenerant\w*)\b/i.test(title)) return "recupero";
  if (/\b(lungo|long run)\b/i.test(title)) return "lungo";
  if (/\b(facile|lento|easy)\b/i.test(title)) return "fondo_lento";
  // Last, so a defaticamento closing a session never takes its figure.
  if (/\bdefatic\w*/i.test(title)) return "recupero";
  if (repeats) return "ripetute";
  if ((km ?? 0) >= LONG_RUN_KM) return "lungo";
  const visual = classifySession({ ...session, date: "" });
  return visual.kind === "ripetute" || visual.kind === "lungo" ? visual.kind : "fondo_lento";
}

/** Shared shape for anything rendered on Oggi/Settimana -- an imported plan's
 * `TrainingSession` (steps present, distance/interval-aware) or a raw Garmin
 * `ScheduledWorkout` (steps absent, only date/sport/title) both satisfy this
 * structurally, so the calendar screens don't need separate render paths. */
export interface DisplaySession {
  date: string;
  sport: string;
  title: string;
  description?: string | null;
  warning?: string | null;
  priority?: "key" | "flexible" | "normal" | "optional" | null;
  min_duration_minutes?: number | null;
  pool_length_m?: number | null;
  steps?: SessionStep[];
  is_short_active?: boolean;
  short_variant?: ShortVariant | null;
}

export interface SessionVisual {
  kind: SessionKind;
  label: string;
  background: string;
  foreground: string;
  /** The saturated sport color: stripes, bars and marks, never text on its own. */
  accent: string;
  illustration: IllustrationName | null;
}

const VISUALS: Record<SessionKind, Omit<SessionVisual, "kind">> = {
  riposo: { label: "Riposo", background: "var(--sport-rest-soft)", foreground: "var(--ink-2)", accent: "var(--sport-rest)", illustration: "riposo" },
  ripetute: { label: "Ripetute", background: "var(--sport-run-soft)", foreground: "var(--accent-ink)", accent: "var(--sport-run)", illustration: "corsa" },
  fondo_lento: { label: "Fondo lento", background: "var(--sport-easy-soft)", foreground: "var(--info-ink)", accent: "var(--sport-easy)", illustration: "fondo_lento" },
  forza: { label: "Forza", background: "var(--sport-strength-soft)", foreground: "var(--warn-ink)", accent: "var(--sport-strength)", illustration: "forza" },
  calisthenics: { label: "Calisthenics", background: "var(--sport-cali-soft)", foreground: "var(--sport-cali-ink)", accent: "var(--sport-cali)", illustration: "forza" },
  nuoto: { label: "Nuoto", background: "var(--sport-easy-soft)", foreground: "var(--info-ink)", accent: "var(--sport-easy)", illustration: null },
  bici: { label: "Bici", background: "var(--sport-bike-soft)", foreground: "var(--sport-bike-ink)", accent: "var(--sport-bike)", illustration: "bici" },
  lungo: { label: "Lungo", background: "var(--sport-long-soft)", foreground: "var(--ok-ink)", accent: "var(--sport-long)", illustration: "corsa" },
};

/** Returns effective steps honoring is_short_active. */
export function effectiveSteps(session: DisplaySession): SessionStep[] {
  if (session.is_short_active && session.short_variant?.steps && session.short_variant.steps.length > 0) {
    return session.short_variant.steps;
  }
  return session.steps ?? [];
}

/** Returns effective title honoring is_short_active. */
export function effectiveTitle(session: Pick<DisplaySession, "title" | "is_short_active" | "short_variant">): string {
  if (session.is_short_active && session.short_variant?.title) {
    return session.short_variant.title;
  }
  return session.title;
}

/** Returns effective description honoring is_short_active. */
export function effectiveDescription(session: DisplaySession): string | null {
  if (session.is_short_active && session.short_variant?.description) {
    return session.short_variant.description;
  }
  return session.description ?? null;
}

/** A continuous run at or above this distance reads as the week's long one. */
const LONG_RUN_KM = 15;

/** Classifies a session into the design's five day-card types. The file format only
 * carries sport + steps, not an explicit category, so this is a heuristic -- good
 * enough to drive card color/illustration, not a source of truth about training
 * intent.
 *
 * "Has an interval step" is *not* that heuristic, which is what this used to test: a
 * plain continuous run is written as a single `interval` step (see
 * `examples/agosto_settembre_2026.yaml`, where `Corsa 40' ritmo costante` is exactly
 * that), so every run in the plan came out "ripetute" and Settimana rendered the whole
 * week in one shade of coral. Repetition work is what has *more than one* effort in it
 * -- a repeat block, or several interval steps with recoveries between them. */
export function classifySession(session: DisplaySession | null): SessionVisual {
  if (!session) return { kind: "riposo", ...VISUALS.riposo };
  if (session.sport === "calisthenics") return { kind: "calisthenics", ...VISUALS.calisthenics };
  if (session.sport === "strength_training") return { kind: "forza", ...VISUALS.forza };
  if (session.sport === "cycling") return { kind: "bici", ...VISUALS.bici };
  if (session.sport === "swimming") return { kind: "nuoto", ...VISUALS.nuoto };

  const steps = effectiveSteps(session);
  const efforts = flattenSteps(steps).filter((s) => s.type === "interval").length;
  if (steps.some(isRepeatBlock)) return { kind: "ripetute", ...VISUALS.ripetute };
  // Checked before "several efforts": a long run with a faster finish (18 km easy, then
  // 3 km at marathon pace) has two efforts and is still a long run, not a rep session.
  if (sessionDistanceKm(session) >= LONG_RUN_KM) {
    return { kind: "lungo", ...VISUALS.lungo, illustration: "corsa" };
  }
  if (efforts > 1) return { kind: "ripetute", ...VISUALS.ripetute };
  return { kind: "fondo_lento", ...VISUALS.fondo_lento };
}

/** 0 for sessions with no step detail (e.g. a live Garmin workout, which only
 * carries date/sport/title -- see `DisplaySession`). Sums every step via
 * `stepDistanceKm` with repeat blocks expanded, so time-based steps
 * (warmup/cooldown/intervals defined in minutes) contribute their pace-estimated
 * distance too and a "6 ×" block counts six times, matching the per-row total shown
 * in the session-detail step list. Steps with no pace of their own are estimated at
 * the session's own slowest pace (see `sessionFallbackPaceSecPerKm`) rather than
 * dropped. */
export function sessionDistanceKm(session: DisplaySession): number {
  if (session.sport === "strength_training" || session.sport === "calisthenics") return 0;
  const steps = effectiveSteps(session);
  if (session.sport === "swimming") {
    // Time-based swim steps at about 2 minutes per 100 m, never at a running pace.
    return flattenSteps(steps).reduce((sum, s) => {
      if (s.duration_type === "distance") return sum + s.duration_value;
      if (s.type === "rest" || s.duration_type === "reps") return sum;
      return sum + s.duration_value / 20;
    }, 0);
  }
  if (session.sport === "cycling") {
    return flattenSteps(steps).reduce((sum, s) => {
      if (s.duration_type === "distance") return sum + s.duration_value;
      if (s.type === "rest" || s.duration_type === "reps") return sum;
      return sum + (s.duration_value * 25.0) / 60.0;
    }, 0);
  }
  const fallbackPace = sessionFallbackPaceSecPerKm(steps);
  return flattenSteps(steps).reduce((sum, s) => sum + stepDistanceKm(s, fallbackPace), 0);
}

/** Estimates total duration in minutes of a session. */
export function sessionDurationMinutes(session: DisplaySession): number {
  const steps = effectiveSteps(session);
  if (!steps || steps.length === 0) {
    if (session.min_duration_minutes) return session.min_duration_minutes;
    if (session.sport === "calisthenics" || session.sport === "strength_training") return 45;
    return 30;
  }
  const fallbackPace = sessionFallbackPaceSecPerKm(steps);
  return flattenSteps(steps).reduce((sum, s) => {
    if (s.duration_type === "time") return sum + s.duration_value;
    // About 3 seconds a repetition, as the backend estimates (`SECONDS_PER_REP`).
    if (s.duration_type === "reps") return sum + (s.duration_value * 3) / 60;
    if (session.sport === "swimming") return sum + s.duration_value * 20;
    if (session.sport === "cycling") {
      // 25 km/h -> 2.4 min per km
      return sum + s.duration_value * 2.4;
    }
    const secPerKm = s.target_pace ? (s.target_pace.slower_sec_per_km + s.target_pace.faster_sec_per_km) / 2 : fallbackPace;
    return sum + (s.duration_value * secPerKm) / 60;
  }, 0);
}

export function weekBounds(reference: Date): { start: Date; end: Date } {
  const day = (reference.getDay() + 6) % 7; // Monday = 0
  const start = new Date(reference);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - day);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { start, end };
}

/** Local calendar date as YYYY-MM-DD. `d.toISOString()` would convert through UTC
 * first, silently shifting the date for any positive-offset timezone (e.g. a local
 * midnight in Rome is still the previous day in UTC) -- read the local components
 * instead. */
export function toDateKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** A YYYY-MM-DD key back as a local-midnight Date, or null if it isn't one.
 *
 * The `T00:00:00` matters: `new Date("2026-08-06")` is parsed as UTC midnight, which in
 * any positive-offset timezone is the *previous* day once read back with local getters --
 * the exact round-trip bug `toDateKey` above avoids in the other direction. */
export function parseDateKey(key: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const parsed = new Date(`${key}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** How many weeks away from the current one the week containing `key` is (negative for
 * past weeks) -- what Settimana's `?date=` needs to open on a given day's week.
 *
 * Rounded, not floored: the two week starts are both local midnights, so a DST switch
 * between them leaves the difference an hour short of a whole number of days. */
export function weekOffsetFromToday(key: string): number {
  const target = parseDateKey(key);
  if (!target) return 0;
  const targetStart = weekBounds(target).start.getTime();
  const currentStart = weekBounds(new Date()).start.getTime();
  return Math.round((targetStart - currentStart) / (7 * 24 * 60 * 60 * 1000));
}

/** `key` moved by `delta` days, still as a YYYY-MM-DD key. `Date.setDate` rolls over
 * month and year ends on its own, so no bounds check is needed here. */
export function shiftDateKey(key: string, delta: number): string {
  const parsed = parseDateKey(key);
  if (!parsed) return key;
  parsed.setDate(parsed.getDate() + delta);
  return toDateKey(parsed);
}

/** A live Garmin calendar entry has no step detail, so it becomes a session with an
 * empty step list rather than being left out. `nutrition.classify_load` (backend)
 * reads an empty-steps session as "something is planned, just not sized" and answers
 * "facile", never "riposo" -- so a day with a Garmin workout but no imported plan
 * still fuels as a training day instead of silently degrading to rest. */
export function workoutsToSessions(workouts: ScheduledWorkout[]): TrainingSession[] {
  return workouts.map((w) => ({ date: w.date, sport: w.sport as Sport, title: w.title, steps: [] }));
}

/** Whitespace/case-normalized title, used to match a local plan session against its
 * Garmin-side `ScheduledWorkout` (dates alone aren't a unique key -- see callers). */
export function normalizeTitle(title: string): string {
  return title.trim().split(/\s+/).join(" ").toLowerCase();
}

export function isoWeekNumber(d: Date): number {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}
