import { formatDistance, formatDistanceNumber, formatPaceMinSec } from "@/lib/format";
import type { DisplayUnits } from "@/lib/settings";
/* Pure derivations for Forma e corse (W1-F). Each takes endpoint payloads and returns
 * what a screen draws; nothing here invents a number. */

import { matchPlannedActivities, planFamily } from "@/components/OffPlanCard";
import { classifySession, shiftDateKey } from "@/lib/sessionVisuals";
import { currentDayKey } from "@/lib/today";
import type { DayState } from "./charts";
import type { FitnessFatigueData, HrZoneTime, RunRepeat, StoredActivity, TrainingSession, WorkoutSegment } from "@/lib/types";

const WEEKDAY = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];
const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

function dateOf(key: string): Date {
  return new Date(`${key}T12:00:00`);
}

/** "Mer 13" (mock-up Corse rows). */
export function shortDay(key: string): string {
  const d = dateOf(key);
  return `${WEEKDAY[d.getDay()]} ${d.getDate()}`;
}

/** "Mer 13 maggio" (mock-up corsa sub). */
export function longDay(key: string): string {
  const d = dateOf(key);
  return `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** "28 marzo". */
export function dayMonth(key: string): string {
  const d = dateOf(key);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function mondayOf(key: string): string {
  const d = dateOf(key);
  const dow = (d.getDay() + 6) % 7;
  return shiftDateKey(key, -dow);
}

export function distanceText(v: number | null | undefined, digits = 1, units: DisplayUnits = "km"): string {
  return v == null ? "—" : formatDistanceNumber(v, units, digits);
}

export function paceText(secPerKm: number | null | undefined, units: DisplayUnits = "km"): string {
  if (secPerKm == null || !Number.isFinite(secPerKm) || secPerKm <= 0) return "—";
  return formatPaceMinSec(secPerKm, units);
}

/** 58 → "58′"; 95 → "1 h 35′". */
export function minutesText(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return "—";
  const m = Math.round(min);
  if (m < 60) return `${m}′`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}′`;
}

/** 58.07 → "58:04"; 101.3 → "1:41:18". */
export function clockText(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return "—";
  const sec = Math.round(min * 60);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function signed(n: number): string {
  const r = Math.round(n);
  return r > 0 ? `+${r}` : r < 0 ? `−${Math.abs(r)}` : "0";
}

// ---- forma curve (GET /body/fitness-fatigue) ------------------------------------------

const VERDICT: Record<string, [string, string]> = {
  ottimale: ["Stai costruendo bene", "Il carico regge"],
  neutro: ["Forma stabile", "Carico e recupero in equilibrio"],
  freschezza: ["Sei fresco", "La forma resta, la fatica è smaltita"],
  molto_affaticato: ["Stai caricando troppo", "La fatica supera la forma"],
  scarico_eccessivo: ["Stai perdendo forma", "Da settimane il carico è basso"],
};

export interface FormaCurve {
  values: number[];
  today: number;
  future: number;
  delta4w: number | null;
  headline: string;
  sub: string;
  rightLabel: string;
  dates: string[];
}

/** CTL history (+ up to 14 projected days, or to the race when it is closer) as the
 * forma curve; the verdict words come from the server's status key, the "+N in 4
 * sett." from CTL now minus CTL 28 days ago, the fatigue direction from ATL over 7 days. */
export function formaCurve(data: FitnessFatigueData): FormaCurve | null {
  const history = data.history ?? [];
  if (history.length < 2) return null;
  const raceDays = data.race_assessment?.days_to_race ?? null;
  const horizon = raceDays != null && raceDays > 0 && raceDays <= 21 ? raceDays : 14;
  const projection = (data.projection ?? []).slice(0, horizon);
  const points = [...history, ...projection];
  const today = history.length - 1;
  const now = history[today];
  const back = history[Math.max(0, today - 28)];
  const weekAgo = history[Math.max(0, today - 7)];
  const delta4w = today >= 14 ? now.ctl - back.ctl : null;
  const [headline, first] = VERDICT[data.current.status.key] ?? [data.current.status.label, ""];
  const atlDelta = now.atl - weekAgo.atl;
  const fatigue = Math.abs(atlDelta) < 1 ? "la fatica è stabile" : atlDelta < 0 ? "la fatica scende" : "la fatica sale";
  const sub = first ? `${first}, ${fatigue}` : fatigue;
  const toRace = raceDays != null && projection.length > 0 && projection.length === raceDays;
  return {
    values: points.map((p) => p.ctl),
    dates: points.map((p) => p.date),
    today,
    future: projection.length,
    delta4w,
    headline,
    sub: sub.charAt(0).toUpperCase() + sub.slice(1),
    rightLabel: toRace ? "gara" : projection.length ? `+${projection.length} gg` : "oggi",
  };
}

// ---- runs, plan matching (GET /activities + the plan) ----------------------------------

export type RunStatus = "fatta" | "fuori_piano";
export type RunFilter = "tutte" | "qualita" | "lunghi" | "fuori";

export interface RunItem {
  activity: StoredActivity;
  status: RunStatus;
  /** Planned session this run fulfilled, when there was one. */
  session: TrainingSession | null;
  glyph: string;
  quality: boolean;
  long: boolean;
}

const GLYPH_WORDS = ["soglia", "salite", "progressivo", "lungo", "ripetute", "fartlek", "gara", "allunghi", "recupero", "tempo", "test", "lento"];

function glyphFromText(text: string): string | null {
  const t = text.toLowerCase();
  return GLYPH_WORDS.find((w) => t.includes(w)) ?? null;
}

/** Runs only (family "run"), newest first, each matched against the plan's sessions of
 * the same day with the same rule Oggi uses (matchPlannedActivities). */
export function runItems(activities: StoredActivity[], sessions: TrainingSession[]): RunItem[] {
  const byDay = new Map<string, StoredActivity[]>();
  for (const a of activities) byDay.set(a.day, [...(byDay.get(a.day) ?? []), a]);
  const items: RunItem[] = [];
  for (const [day, list] of byDay) {
    const planned = sessions.filter((x) => x.date === day);
    const { done } = matchPlannedActivities(list, planned);
    for (const a of list) {
      if (a.family !== "run") continue;
      const idx = done.findIndex((d) => d === a);
      const session = idx >= 0 ? planned[idx] : null;
      const kind = session ? classifySession(session).kind : null;
      const glyph = glyphFromText(session?.title ?? a.title ?? "") ?? (kind === "ripetute" ? "ripetute" : kind === "lungo" ? "lungo" : session ? "lento" : "corsa libera");
      const long = kind === "lungo" || (a.distance_km ?? 0) >= 15 || a.minutes >= 90;
      const quality = kind === "ripetute" || ["soglia", "salite", "progressivo", "ripetute", "fartlek", "tempo", "test", "gara"].includes(glyph);
      items.push({ activity: a, status: session ? "fatta" : "fuori_piano", session, glyph, quality, long });
    }
  }
  return items.sort((a, b) => b.activity.day.localeCompare(a.activity.day) || (b.activity.start_time ?? "").localeCompare(a.activity.start_time ?? ""));
}

export function filterRuns(items: RunItem[], filter: RunFilter): RunItem[] {
  if (filter === "qualita") return items.filter((i) => i.quality);
  if (filter === "lunghi") return items.filter((i) => i.long);
  if (filter === "fuori") return items.filter((i) => i.status === "fuori_piano");
  return items;
}

/** Km per Monday-week for the last `weeks` weeks, oldest first, current week last. */
export function weeklyKm(items: RunItem[], weeks: number, todayKey = currentDayKey()): { values: number[]; mondays: string[] } {
  const lastMonday = mondayOf(todayKey);
  const mondays = Array.from({ length: weeks }, (_, i) => shiftDateKey(lastMonday, -7 * (weeks - 1 - i)));
  const values = mondays.map((m) => {
    const end = shiftDateKey(m, 7);
    const total = items.filter((i) => i.activity.day >= m && i.activity.day < end).reduce((sum, i) => sum + (i.activity.distance_km ?? 0), 0);
    return Math.round(total * 10) / 10;
  });
  return { values, mondays };
}

// ---- adherence (plan sessions + GET /activities) ---------------------------------------

/** One square per day from the Monday `weeks-1` weeks ago through Sunday of this week. */
export function adherenceDays(sessions: TrainingSession[], activities: StoredActivity[], weeks: number, todayKey = currentDayKey()): { days: { date: string; state: DayState }[]; done: number; planned: number } {
  const first = shiftDateKey(mondayOf(todayKey), -7 * (weeks - 1));
  const days: { date: string; state: DayState }[] = [];
  let done = 0;
  let planned = 0;
  for (let i = 0; i < weeks * 7; i++) {
    const day = shiftDateKey(first, i);
    const plannedHere = sessions.filter((x) => x.date === day);
    const acts = activities.filter((a) => a.day === day);
    if (day > todayKey) {
      days.push({ date: day, state: "futuro" });
      continue;
    }
    const { done: matched, offPlan } = matchPlannedActivities(acts, plannedHere);
    const doneHere = matched.filter(Boolean).length;
    if (plannedHere.length) {
      planned += plannedHere.length;
      done += doneHere;
    }
    let state: DayState;
    if (plannedHere.length && doneHere > 0) state = "fatta";
    else if (plannedHere.length && day === todayKey) state = "oggi";
    else if (plannedHere.length) state = "saltata";
    else if (offPlan.length) state = "extra";
    else state = "riposo";
    days.push({ date: day, state });
  }
  return { days, done, planned };
}

/** Planned sessions done per week (percent) — "Aderenza, 8 settimane" on the coach screen. */
export function weeklyAdherence(sessions: TrainingSession[], activities: StoredActivity[], weeks: number, todayKey = currentDayKey()): { values: (number | null)[]; mondays: string[] } {
  const lastMonday = mondayOf(todayKey);
  const mondays = Array.from({ length: weeks }, (_, i) => shiftDateKey(lastMonday, -7 * (weeks - 1 - i)));
  const values = mondays.map((m) => {
    const { done, planned } = adherenceDays(
      sessions.filter((x) => x.date >= m && x.date < shiftDateKey(m, 7)),
      activities.filter((a) => a.day >= m && a.day < shiftDateKey(m, 7)),
      1,
      shiftDateKey(m, 6) < todayKey ? shiftDateKey(m, 6) : todayKey
    );
    return planned ? Math.round((done / planned) * 100) : null;
  });
  return { values, mondays };
}

// ---- one run (GET /coach/workout-analysis/{id}) ----------------------------------------

/** Heart rate over time from the analysis segments: one point at the start and end of
 * each segment, so the line follows the segments as recorded (no per-second stream is
 * served). */
export function hrSeries(segments: WorkoutSegment[]): { values: number[]; minutes: number[] } {
  const values: number[] = [];
  const minutes: number[] = [];
  let t = 0;
  for (const seg of segments) {
    if (seg.avg_hr == null) {
      t += seg.duration_min;
      continue;
    }
    values.push(seg.avg_hr, seg.avg_hr);
    minutes.push(t, t + seg.duration_min);
    t += seg.duration_min;
  }
  return { values, minutes };
}

/** Time in three heart-rate zones, per segment, against the athlete's zones from
 * GET /coach/plan (aerobic and threshold heart rate). Segment granularity: an estimate. */
export function zoneSeconds(segments: WorkoutSegment[], aerobicHr: number, thresholdHr: number): { label: string; seconds: number }[] | null {
  let easy = 0;
  let mid = 0;
  let hard = 0;
  for (const seg of segments) {
    if (seg.avg_hr == null) continue;
    const sec = seg.duration_min * 60;
    if (seg.avg_hr < aerobicHr) easy += sec;
    else if (seg.avg_hr < thresholdHr) mid += sec;
    else hard += sec;
  }
  if (easy + mid + hard === 0) return null;
  return [
    { label: "Facile", seconds: easy },
    { label: "Medio", seconds: mid },
    { label: "Forte", seconds: hard },
  ];
}

/** Real time in Z1–Z5 (Garmin), with the bpm range as the sub-label. Null without data. */
export function garminZones(zones: HrZoneTime[] | null | undefined): { label: string; sub?: string; seconds: number }[] | null {
  if (!zones || zones.length === 0 || zones.every((z) => !(z.seconds > 0))) return null;
  return [...zones].sort((a, b) => a.zone - b.zone).map((z) => ({
    label: `Z${z.zone}`,
    seconds: z.seconds,
    sub: z.low_bpm != null ? (z.high_bpm != null ? `${z.low_bpm}–${z.high_bpm} bpm` : `da ${z.low_bpm} bpm`) : undefined,
  }));
}

/** "4′00″" for a duration in seconds; "—" when missing. */
export function clock(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "—";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const r = total % 60;
  return m > 0 ? `${m}′${String(r).padStart(2, "0")}″` : `${r}″`;
}

/** "1 km" / "400 m" for a distance in metres. */
export function metres(m: number | null | undefined, units: DisplayUnits = "km"): string {
  if (m == null || !Number.isFinite(m) || m <= 0) return "";
  return m >= 1000 ? formatDistance(m / 1000, units, 2) : `${Math.round(m)} m`;
}

export interface RepeatRow { n: number; size: string; pace: string; hr: string; recovery: string }

export function repeatRows(repeats: RunRepeat[] | null | undefined, units: DisplayUnits = "km"): RepeatRow[] {
  return (repeats ?? []).map((r) => ({
    n: r.n,
    size: metres(r.distance_m, units) || clock(r.duration_s),
    pace: r.avg_pace_sec ? paceText(r.avg_pace_sec, units) : "—",
    hr: r.avg_hr != null ? `${Math.round(r.avg_hr)}` : "—",
    recovery: r.recovery_s != null ? clock(r.recovery_s) : "",
  }));
}

export { planFamily };
