import type { Phase, PhaseKind } from "@/components/v2";
import { shiftDateKey, toDateKey, weekBounds } from "@/lib/sessionVisuals";

export type GoalKind = "5k" | "10k" | "mezza" | "maratona" | "forma" | "ripartire";
export type TargetMode = "finire" | "migliorare" | "preciso";
export type Push = "prudente" | "equilibrato" | "ambizioso";

export interface CreateState {
  goal: GoalKind;
  date: string;
  target: TargetMode;
  time: string;
  days: number[];
  longDay: 5 | 6;
  weekday: number;
  weekend: number;
  likes: string[];
  where: string[];
  extra: string[];
  avoid: string[];
  push: Push;
}

export const GOALS: { value: GoalKind; label: string; km: number | null }[] = [
  { value: "5k", label: "5 km", km: 5 },
  { value: "10k", label: "10 km", km: 10 },
  { value: "mezza", label: "Mezza", km: 21.0975 },
  { value: "maratona", label: "Maratona", km: 42.195 },
  { value: "forma", label: "Stare in forma", km: null },
  { value: "ripartire", label: "Ripartire", km: null },
];

export const LIKES = ["Ripetute", "Salite", "Progressivi", "Fartlek", "Lunghi lenti"];
export const WHERE = ["Strada", "Sterrato", "Pista", "Tapis roulant"];
export const EXTRA = ["Forza 1 volta", "Mobilità", "Bici di scarico"];
export const AVOID = ["Salite", "Doppie sedute", "Pista"];
export const WEEKDAY_MAX = [40, 60, 75, 90];
export const WEEKEND_MAX = [75, 90, 120, 150];
export const DAY_LETTERS = ["L", "M", "M", "G", "V", "S", "D"];
export const DAY_NAMES = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
export const DAY_SHORT = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];

export function defaultCreateState(today = new Date()): CreateState {
  const d = new Date(today);
  d.setDate(d.getDate() + 26 * 7);
  return { goal: "10k", date: toDateKey(d), target: "migliorare", time: "", days: [1, 3, 5, 6], longDay: 6, weekday: 60, weekend: 120, likes: [], where: ["Strada"], extra: [], avoid: [], push: "equilibrato" };
}

export function isRace(goal: GoalKind): boolean {
  return GOALS.find((g) => g.value === goal)?.km != null;
}

/** "44:59" or "1:45:00" → seconds; null when empty or not a time. */
export function parseRaceTime(text: string): number | null {
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const sec = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Number(m[3]) < 60 && sec > 0 ? sec : null;
}

export function minutesText(m: number): string {
  if (m >= 150) return "2 h+";
  if (m >= 60 && m % 60 === 0) return `${m / 60} h`;
  if (m > 60) return `${Math.floor(m / 60)} h ${m % 60}′`;
  return `${m}′`;
}

/** The server's phase rule (`models.race_phase`): weeks to the race > 12 base, > 4
 * costruzione, > 1 picco, else scarico — applied to every Monday from next week. */
export function racePhases(raceDate: string, today = new Date()): { phases: Phase[]; weeks: number } {
  const race = new Date(`${raceDate}T12:00:00`).getTime();
  let monday = toDateKey(weekBounds(today).start);
  monday = shiftDateKey(monday, 7);
  const counts: Record<PhaseKind, number> = { base: 0, build: 0, peak: 0, taper: 0 };
  let weeks = 0;
  for (let i = 0; i < 60; i++) {
    const t = new Date(`${monday}T12:00:00`).getTime();
    if (t > race) break;
    const w = (race - t) / (7 * 86_400_000);
    const kind: PhaseKind = w > 12 ? "base" : w > 4 ? "build" : w > 1 ? "peak" : "taper";
    counts[kind] += 1;
    weeks += 1;
    monday = shiftDateKey(monday, 7);
  }
  const phases = (["base", "build", "peak", "taper"] as PhaseKind[]).filter((k) => counts[k] > 0).map((k) => ({ kind: k, weeks: counts[k] }));
  return { phases, weeks };
}

/** What the chips say, as the structured preferences sent with the draft (no free text). */
export function preferencesPrompt(st: CreateState): string {
  const lines = [
    `Giorni disponibili: ${st.days.map((d) => DAY_NAMES[d]).join(", ")}.`,
    `Lungo il ${DAY_NAMES[st.longDay].toLowerCase()}.`,
    `Feriali al massimo ${st.weekday} minuti, weekend al massimo ${st.weekend >= 150 ? "oltre 2 ore" : `${st.weekend} minuti`}.`,
    st.likes.length ? `Lavori preferiti: ${st.likes.join(", ")}.` : "",
    st.where.length ? `Dove corre: ${st.where.join(", ")}.` : "",
    st.extra.length ? `In più: ${st.extra.join(", ")}.` : "",
    st.avoid.length ? `Da evitare: ${st.avoid.join(", ")}.` : "",
    `Quanto spingere: ${st.push}.`,
    st.goal !== "forma" && st.goal !== "ripartire" ? `Obiettivo sul tempo: ${st.target === "finire" ? "finire" : st.target === "migliorare" ? "migliorare il proprio tempo" : `tempo preciso ${st.time}`}.` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

export function goalName(st: CreateState): string {
  const g = GOALS.find((x) => x.value === st.goal)!;
  if (!g.km) return g.label;
  const t = st.target === "preciso" && parseRaceTime(st.time) ? ` in ${st.time}` : "";
  return `${g.label}${t}`;
}
