/** What Oggi says and in which order, as plain functions: the components only draw it. */

import { distanceFor, type SessionPhase } from "./model";
import type { RowVM, SessionVM, TodayVM } from "./viewModel";

export const SPORT_WORD: Record<string, string> = {
  running: "corsa",
  cycling: "bici",
  swimming: "nuoto",
  strength_training: "forza",
  calisthenics: "calisthenics",
};

export function todayMode({ ready, hasPlan, garmin, hasSession, recorded }: {
  /** Calendar access and display units are known. */
  ready: boolean;
  /** Any program, paused ones included. */
  hasPlan: boolean;
  garmin: boolean;
  hasSession: boolean;
  /** A recorded activity to read after today's session. */
  recorded: boolean;
}): TodayVM["mode"] {
  if (!ready) return "loading";
  if (!hasPlan && !garmin) return "empty";
  if (hasSession && recorded) return "post";
  return hasSession ? "pre" : "rest";
}

/** The greeting: the italic word first. After a session it says what was done. */
export function greeting(vm: Pick<TodayVM, "mode" | "firstName" | "post">): [serif: string, rest: string] {
  if (vm.mode === "post") return ["Bella", (vm.post?.sport ?? "running") === "running" ? " corsa." : " seduta."];
  return vm.firstName ? ["Buongiorno,", ` ${vm.firstName}`] : ["Buongiorno", ""];
}

/** Which rows the week strip shows in its own way: yesterday's missed session always,
 * tomorrow only when it is one of the seven days on screen. */
export function splitRows(rows: readonly RowVM[], week: TodayVM["week"]): { missed: RowVM | undefined; rows: RowVM[] } {
  if (!week) return { missed: undefined, rows: [...rows] };
  const todayAt = week.days.findIndex((d) => d.today);
  const tomorrowShown = todayAt >= 0 && todayAt + 1 < week.days.length;
  return {
    missed: rows.find((r) => r.key === "missed"),
    rows: rows.filter((r) => r.key !== "missed" && !(r.key === "tomorrow" && tomorrowShown)),
  };
}

/** One of the three figures above a chart. */
export interface ReadingItem {
  value: string;
  unit?: string;
  label: string;
  /** The value is a word ("Ripetuta 2 di 3"), not a number. */
  text?: boolean;
}

export function minutesParts(minutes: number): { value: string; unit: string } {
  const m = Math.round(minutes);
  if (m < 60) return { value: String(m), unit: "min" };
  const rest = m % 60;
  return rest === 0 ? { value: String(m / 60), unit: "h" } : { value: `${Math.floor(m / 60)} h ${String(rest).padStart(2, "0")}`, unit: "min" };
}

/** Sports whose steps are read as a pace. */
const PACED_SPORTS = new Set(["running", "cycling", "swimming"]);

type Totals = Pick<SessionVM, "minutes" | "km" | "pace" | "repeats" | "phases" | "sport" | "units">;

const sportOf = (session: Pick<SessionVM, "sport">) => session.sport ?? "running";
const perWord = (unit: string) => unit.replace(/^\//, "al ");
/** Swimming distances above a chart: "1.100 m", the columns are narrow. */
const short = <T extends { unit: string }>(figure: T): T => (figure.unit === "metri" ? { ...figure, unit: "m" } : figure);

/** The whole session: only the figures it really has. */
export function sessionTotals(session: Totals): ReadingItem[] {
  const sport = sportOf(session);
  const items: ReadingItem[] = [];
  if (session.minutes > 0) items.push({ ...minutesParts(session.minutes), label: "durata" });
  if (session.km > 0) items.push({ ...short(distanceFor(sport, session.km, session.units)), label: "distanza" });
  const phases = session.phases;
  if (session.pace) {
    const unit = phases[0]?.unit ?? (sport === "swimming" ? "/100 m" : `/${session.units ?? "km"}`);
    items.push({ value: session.pace, label: `${perWord(unit)}${session.repeats && unit !== "/100 m" ? " nelle ripetute" : ""}` });
  } else if (phases.length > 1) {
    items.push(PACED_SPORTS.has(sport) && !phases.some((p) => p.paced) ? { value: "libero", label: "ritmo" } : { value: String(phases.length), label: "fasi" });
  }
  return items;
}

export const phaseName = (phases: readonly SessionPhase[], phase: SessionPhase) => {
  const reps = phases.filter((p) => p.type === "interval").length;
  return phase.type === "interval" && reps > 1 ? `${phase.label} di ${reps}` : phase.label;
};

/** The figures of the phase under the finger or the cursor; the totals otherwise. */
export function sessionReading(session: Totals, index: number | null): { items: ReadingItem[]; valueText: string } {
  const phase = index == null ? undefined : session.phases[index];
  if (!phase) {
    const items = sessionTotals(session);
    return { items, valueText: `Intera seduta: ${items.map((i) => [i.value, i.unit, i.unit ? "" : i.label].filter(Boolean).join(" ")).join(", ")}` };
  }
  const name = phaseName(session.phases, phase);
  const items: ReadingItem[] = [
    { value: name, label: "fase", text: true },
    { ...short(phase.measure), label: phase.measure.unit === "min" || phase.measure.unit === "volte" ? "durata" : "distanza" },
  ];
  if (phase.paced) items.push({ value: phase.pace, label: perWord(phase.unit) });
  else if (PACED_SPORTS.has(sportOf(session))) items.push({ value: phase.pace, label: "ritmo libero" });
  const pace = phase.paced ? `${phase.pace} ${perWord(phase.unit)}` : PACED_SPORTS.has(sportOf(session)) ? "ritmo libero" : null;
  return { items, valueText: [name, `${phase.measure.value} ${phase.measure.unit}`, pace].filter(Boolean).join(", ") };
}

/** Which phases carry their pace on the chart: the hard ones with a real target, wide
 * enough and not on top of the tag before. Positions are on the chart's 300 units. */
export function paceTags(phases: readonly SessionPhase[], width = 300): { index: number; x: number }[] {
  const total = phases.reduce((a, p) => a + p.minutes, 0) || 1;
  const out: { index: number; x: number }[] = [];
  let start = 0;
  phases.forEach((p, index) => {
    const size = (p.minutes / total) * width;
    const x = start + size / 2;
    start += size;
    if (!p.paced || p.level < 3.3 || size <= 18) return;
    // "4:40/km" needs less room than "1:52/100 m".
    if (out.length && x - out[out.length - 1].x < (p.unit === "/100 m" ? 76 : 52)) return;
    out.push({ index, x });
  });
  return out;
}
