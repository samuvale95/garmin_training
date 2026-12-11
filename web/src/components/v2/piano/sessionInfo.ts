import { flattenSteps } from "@/lib/types";
import type { Step } from "@/lib/types";
import { formatPaceMinSec } from "@/lib/format";
import type { TrainingSession } from "@/lib/types";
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
export function sessionShortValue(session: DisplaySession): string {
  const km = sessionDistanceKm(session);
  if (km >= 15) return `${formatKm(km)} km`;
  const min = Math.round(sessionDurationMinutes(session));
  return min > 0 ? `${min}′` : "";
}

export function formatKm(km: number): string {
  return km.toLocaleString("it-IT", { maximumFractionDigits: km >= 10 ? 0 : 1 });
}

export function minutesLabel(min: number): string {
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
  minutes: number;
  /** Mean target pace in s/km, null when the step has none. */
  pace: number | null;
  paceLabel: string | null;
}

/** The session as consecutive segments (repeats expanded, equal neighbours merged): the
 * relief chart and the phase rows of the day detail. */
export function sessionSegments(session: DisplaySession): Segment[] {
  const steps = flattenSteps(effectiveSteps(session));
  const out: Segment[] = [];
  for (const s of steps) {
    const pace = s.target_pace ? (s.target_pace.slower_sec_per_km + s.target_pace.faster_sec_per_km) / 2 : null;
    let minutes = 0;
    if (s.duration_type === "time") minutes = s.duration_value;
    else if (s.duration_type === "distance") minutes = (s.duration_value * (pace ?? 360)) / 60;
    else minutes = (s.duration_value * 3) / 60;
    const paceLabel = s.target_pace ? formatPaceMinSec(s.target_pace.faster_sec_per_km) : null;
    const label = s.note?.trim() || STEP_LABEL[s.type];
    const prev = out.at(-1);
    if (prev && prev.label === label && prev.pace === pace) {
      prev.minutes += minutes;
      continue;
    }
    out.push({ label, minutes, pace, paceLabel });
  }
  return out.filter((s) => s.minutes > 0);
}

/** The last segment's pace with a target: "finale" in the day hero. */
export function finalPace(segments: Segment[]): string | null {
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    if (seg.paceLabel && seg.label !== "Defaticamento") return seg.paceLabel;
  }
  return null;
}

/** "Progressivo 50′" → ["Progressivo", "50′"]: the two display lines of the hero. The
 * second line is the short value when the title has a single word. */
export function heroLines(session: DisplaySession): [string, string] {
  const title = effectiveTitle(session).trim();
  const space = title.indexOf(" ");
  if (space > 0 && title.length > 12) return [title.slice(0, space), title.slice(space + 1)];
  return [title, sessionShortValue(session)];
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

