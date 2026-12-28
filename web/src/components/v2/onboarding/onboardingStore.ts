"use client";

import { create } from "zustand";
import type { DraftAttempt } from "@/lib/onboardingDraft";
import {
  describeRun, isRecentRun, parsePlanningFields, planningFields, recentConflict, recentRun, RECENT_RUN, sameRun,
  type DeclaredTraining, type PlanningErrors, type PlanningFields, type RecentConflict, type RecentRun,
} from "@/lib/planningProfile";
import type { AthleteData, AthleteDataInput, AthleteExperience, AthleteInjury, AthleteSex } from "@/lib/types";

/** The first-run flow, in order. Slugs are the routes under /onboarding. */
export const ONBOARDING_STEPS = ["su-di-te", "come-corri", "orologio", "storico", "strava", "obiettivo", "livello", "generazione", "pronto"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** "Passo N di 5" for each step (the watch, its history and Strava share step 3, as in
 * the mock-up); null for the loaders and the summary. */
export const STEP_NUMBER: Record<OnboardingStep, number | null> = {
  "su-di-te": 1,
  "come-corri": 2,
  orologio: 3,
  storico: 3,
  strava: 3,
  obiettivo: 4,
  livello: 5,
  generazione: null,
  pronto: null,
};

export type GoalKind = "mezza" | "10k" | "maratona" | "forma";

export const GOAL_KINDS: readonly { value: GoalKind; label: string; km: number | null }[] = [
  { value: "mezza", label: "Mezza maratona", km: 21.0975 },
  { value: "10k", label: "10 km", km: 10 },
  { value: "maratona", label: "Maratona", km: 42.195 },
  { value: "forma", label: "Stare in forma", km: null },
];

/** Weekday time cap on the livello step: minutes, or "75" meaning 75 or more. */
export type WeekdayTime = "45" | "60" | "75";

interface AthleteEdits {
  birthYear?: string;
  height?: string;
  weight?: string;
  sex?: AthleteSex | null;
  experience?: AthleteExperience | null;
  /** 2 stands for the "1–2" chip, 5 for "5+". */
  runsPerWeek?: number | null;
  injuries?: AthleteInjury[];
}

export interface OnboardingAnswers extends AthleteEdits {
  planning?: Partial<PlanningFields>;
  /** The stored recent run when the user first typed over it. */
  recentSeen?: RecentRun;
  goalKind: GoalKind | null;
  raceName: string;
  raceDate: string;
  targetTime: string;
  /** 0 = Monday … 6 = Sunday (the server's convention). */
  days: number[];
  longDay: 5 | 6;
  weekdayTime: WeekdayTime;
}

interface OnboardingState extends OnboardingAnswers {
  /** Furthest step reached: /onboarding resumes here after a reload. */
  reached: OnboardingStep;
  /** Server objects already created, so a reload never creates them twice (a plan
   * generation spends an AI credit). */
  goalId: string | null;
  goalKey: string | null;
  draftId: string | null;
  draftAttempt: DraftAttempt | null;
  /** The user agreed to spend an AI credit on the first plan. */
  creditOk: boolean;
  /** Set once the plan is active: the flow is over. */
  finished: boolean;
  set: (patch: Partial<OnboardingAnswers>) => void;
  reach: (step: OnboardingStep) => void;
  remember: (patch: Partial<Pick<OnboardingState, "goalId" | "goalKey" | "draftId" | "draftAttempt" | "creditOk" | "finished">>) => void;
  /** One field of "Corsa recente"; `athlete` is the profile shown under it. */
  setPlanning: (field: keyof PlanningFields, value: string, athlete: DeclaredTraining | null | undefined) => PlanningErrors | undefined;
  /** The answer to "which recent run?": the one typed, or the one saved elsewhere.
   * False, and nothing changes, if the typed run is no longer the one asked about. */
  keepRecent: (keep: "mine" | "theirs", conflict: RecentConflict) => boolean;
  /** Forget the answers the server now has; those changed since `sent` stay. */
  clearProfileEdits: (sent: ProfileEdits) => void;
  reset: () => void;
}

const EMPTY_PROFILE_EDITS = {
  birthYear: undefined,
  height: undefined,
  weight: undefined,
  sex: undefined,
  experience: undefined,
  runsPerWeek: undefined,
  injuries: undefined,
  planning: undefined,
  recentSeen: undefined,
};

type ProfileEdits = AthleteEdits & Pick<OnboardingAnswers, "planning" | "recentSeen">;

const hasRun = (planning: Partial<PlanningFields> | undefined) => RECENT_RUN.some((field) => planning?.[field] !== undefined);

const STORE_KEY = "passo-onboarding"; // the single entry of earlier releases

/** The draft in the browser: one key for each answer, or for the answers that only make
 * sense together (the block is written as the tab shows it). Two tabs share it, and every
 * write is one `setItem` of one key: nothing else is read and written back, so a tab cannot
 * put back its old copy of another answer, however close the two writes are. */
const RUN_UNIT = ["recentDistance", "recentDuration", "recentDate", "recentSeen"];
const PROFILE_UNITS: readonly (readonly string[])[] = [
  ["birthYear"], ["height"], ["weight"], ["sex"], ["experience"], ["runsPerWeek"], ["injuries"], ["weeklyMinutes"], RUN_UNIT,
];
const UNITS: readonly (readonly string[])[] = [
  ...PROFILE_UNITS,
  ["goalKind", "raceName", "raceDate", "targetTime"], ["days", "longDay", "weekdayTime"],
  ["reached"], ["goalId", "goalKey"], ["draftId", "draftAttempt"], ["creditOk"], ["finished"],
];

type Values = Record<string, unknown>;
interface Entry { id: string; value: Values }
/** Kept beside an answer, never over it: what happened to the write named `id` (saved or
 * dropped: `done`; laid over it: `over`), and the run last saved with the one it replaced. */
interface Note {
  id?: string;
  done?: boolean;
  over?: Values;
  sent?: { seen: RecentRun; run: RecentRun };
}

const keyOf = (unit: readonly string[]) => unit[0];
const noteKey = (unit: readonly string[]) => `note:${unit[0]}`;
const pick = (values: Values, unit: readonly string[]) => Object.fromEntries(unit.map((field) => [field, values[field]]));

const PREFIX = "passo-onboarding:";

/** localStorage under PREFIX, or this tab's memory when the browser refuses to store. */
const memory = new Map<string, string>();
const box = {
  get(name: string): string | null {
    try {
      return memory.get(name) ?? window.localStorage.getItem(`${PREFIX}${name}`);
    } catch {
      return memory.get(name) ?? null;
    }
  },
  set(name: string, value: unknown) {
    const raw = JSON.stringify(value);
    try {
      window.localStorage.setItem(`${PREFIX}${name}`, raw);
      memory.delete(name);
    } catch {
      memory.set(name, raw);
    }
  },
  remove(name: string) {
    memory.delete(name);
    try {
      window.localStorage.removeItem(`${PREFIX}${name}`);
    } catch {
      // Storage blocked: there was nothing stored.
    }
  },
};

function parse<T>(key: string): T | null {
  try {
    return JSON.parse(box.get(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

/** Read the older draft in place. Opening a tab never publishes its snapshot. */
function readOldDraft(): Values {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const old = JSON.parse(raw ?? "null") as { state?: object; version?: number } | null;
    return old?.state ? flatten((old.version ?? 0) >= 3 ? old.state : migrateOnboarding(old.state)) : {};
  } catch {
    return {};
  }
}

function readEntry(unit: readonly string[], legacy: Values): Entry | null {
  const entry = parse<Entry>(keyOf(unit));
  if (entry) return entry;
  // An existing per-answer entry, even an empty one, supersedes the older draft.
  return unit.some((field) => legacy[field] !== undefined) ? { id: "legacy", value: pick(legacy, unit) } : null;
}

function readUnit(unit: readonly string[], legacy: Values): Values {
  const entry = readEntry(unit, legacy);
  if (!entry) return {};
  const note = parse<Note>(noteKey(unit));
  if (note?.id === entry.id) return note.done ? {} : { ...entry.value, ...note.over };
  // Typed without knowing that the run before it had just been saved: that one, not the
  // one it replaced, is what this is now compared with.
  const seen = entry.value.recentSeen as RecentRun | undefined;
  return note?.sent && seen && sameRun(seen, note.sent.seen) ? { ...entry.value, recentSeen: note.sent.run } : entry.value;
}

/** The planning answers are kept one by one, beside the others. */
function flatten(state: object): Values {
  const { planning, ...rest } = state as { planning?: Partial<PlanningFields> };
  return { ...rest, ...planning };
}

function write(values: Values, changed: readonly string[]) {
  const legacy = readOldDraft();
  for (const unit of UNITS) {
    if (!unit.some((field) => changed.includes(field))) continue;
    const value = pick(values, unit);
    // The same answer again is not a new one (a saved run stays saved).
    if (JSON.stringify(value) === JSON.stringify(pick(readUnit(unit, legacy), unit))) continue;
    box.set(keyOf(unit), { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, value });
  }
}

/** The onboarding is over: no profile answer stays in the browser. The other answers of
 * an older draft move to their own entries before it goes. */
function forgetProfile() {
  const legacy = readOldDraft();
  for (const unit of UNITS) {
    if (PROFILE_UNITS.includes(unit)) continue;
    const entry = readEntry(unit, legacy);
    if (entry?.id === "legacy") box.set(keyOf(unit), entry);
  }
  try {
    window.localStorage.removeItem(STORE_KEY);
  } catch {
    // Storage blocked.
  }
  for (const unit of PROFILE_UNITS) {
    box.remove(keyOf(unit));
    box.remove(noteKey(unit));
  }
}

const DEFAULTS: OnboardingAnswers = {
  ...EMPTY_PROFILE_EDITS,
  goalKind: null,
  raceName: "",
  raceDate: "",
  targetTime: "",
  days: [1, 3, 6],
  longDay: 6,
  weekdayTime: "60",
};

const START = {
  ...DEFAULTS,
  reached: "su-di-te" as OnboardingStep,
  goalId: null as string | null,
  goalKey: null as string | null,
  draftId: null as string | null,
  draftAttempt: null as DraftAttempt | null,
  creditOk: false,
  finished: false,
};

/** The draft as the browser has it now, whoever wrote each answer. */
function load(): typeof START {
  const legacy = readOldDraft();
  const { weeklyMinutes, recentDistance, recentDuration, recentDate, ...rest } =
    Object.assign({}, ...UNITS.map((unit) => readUnit(unit, legacy))) as Values;
  const planning = Object.entries({ weeklyMinutes, recentDistance, recentDuration, recentDate }).filter(([, value]) => value !== undefined);
  return { ...START, ...rest, planning: planning.length ? (Object.fromEntries(planning) as Partial<PlanningFields>) : undefined };
}

/** The typed run, whole: older drafts kept only the fields retyped, over the run seen then. */
const typedRun = (edits: ProfileEdits) => recentRun({ ...edits.recentSeen, ...edits.planning });

function needsRunRewrite({ planning, recentSeen }: ProfileEdits): boolean {
  return hasRun(planning) && !recentSeen && RECENT_RUN.some((field) => planning?.[field] === undefined);
}

function rewriteRunErrors(edits: ProfileEdits): PlanningErrors {
  return { recentDuration: `Avevi scritto: ${describeRun(typedRun(edits))}. Non so a quale corsa si riferisse: controlla e riscrivi la corsa recente.` };
}

export function runningPlanningFields(edits: ProfileEdits, athlete: DeclaredTraining | null | undefined): PlanningFields {
  return {
    ...planningFields(athlete),
    ...edits.planning,
    ...(hasRun(edits.planning) && typedRun(edits)),
  };
}

const order = (step: OnboardingStep) => ONBOARDING_STEPS.indexOf(step);

export const useOnboarding = create<OnboardingState>()((set, get) => {
  /** Writes what changes, then shows the draft with what other tabs wrote too, without
   * waiting for their `storage` event. */
  const commit = (patch: object) => {
    const changed = flatten(patch);
    write({ ...flatten(get()), ...changed }, Object.keys(changed));
    set(load());
  };
  return {
    ...load(),
    set: commit,
    reach: (step) => {
      if (order(step) > order(load().reached)) commit({ reached: step });
      else set(load());
    },
    remember: (patch) => {
      commit(patch);
      if (!patch.finished) return;
      forgetProfile();
      set(load());
    },
    setPlanning: (field, value, athlete) => {
      const shown = get();
      if (!isRecentRun(field)) {
        commit({ planning: { [field]: value } });
        return;
      }
      const stored = recentRun(planningFields(athlete));
      if (needsRunRewrite(shown)) {
        commit({ planning: { ...recentRun({}), [field]: value }, recentSeen: stored });
        return rewriteRunErrors(shown);
      }
      const run = recentRun(runningPlanningFields(shown, athlete));
      commit({ planning: { ...run, [field]: value }, recentSeen: shown.recentSeen ?? stored });
    },
    keepRecent: (keep, { mine, theirs }) => {
      // The id is read first: an answer written after it stays whatever is decided here.
      const entry = readEntry(RUN_UNIT, readOldDraft());
      const now = load();
      const unchanged = !!entry && !!now.planning && sameRun(typedRun(now), mine);
      if (unchanged) box.set(noteKey(RUN_UNIT), keep === "mine" ? { id: entry.id, over: { recentSeen: theirs } } : { id: entry.id, done: true });
      set(load());
      return unchanged;
    },
    clearProfileEdits: (sent) => {
      const legacy = readOldDraft();
      for (const unit of PROFILE_UNITS) {
        const entry = readEntry(unit, legacy);
        if (!entry) continue;
        const now = readUnit(unit, legacy);
        if (unit === RUN_UNIT) {
          // The recent run goes as one: forgotten only if all of it is what was sent.
          if (!hasRun(sent.planning)) continue;
          const run = typedRun(sent);
          const done = sameRun(typedRun({ recentSeen: now.recentSeen as RecentRun | undefined, planning: now as Partial<PlanningFields> }), run);
          box.set(noteKey(unit), { id: done ? entry.id : undefined, done, sent: { seen: sent.recentSeen ?? recentRun({}), run } });
        } else if (JSON.stringify(pick(now, unit)) === JSON.stringify(pick(flatten(sent), unit))) {
          box.set(noteKey(unit), { id: entry.id, done: true });
        }
      }
      set(load());
    },
    reset: () => {
      try {
        window.localStorage.removeItem(STORE_KEY);
      } catch {
        // Storage blocked.
      }
      for (const unit of UNITS) {
        box.remove(keyOf(unit));
        box.remove(noteKey(unit));
      }
      set(load());
    },
  };
});

// Two tabs share one draft: show here what the other one writes.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key.startsWith(STORE_KEY)) useOnboarding.setState(load());
  });
}

/** "72,5" or "72.5" → 72.5; "" → null; anything else → NaN (caller validates). */
export function parseNumber(raw: string): number | null {
  const trimmed = raw.trim().replace(",", ".");
  if (!trimmed) return null;
  return /^\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

export function migrateOnboarding(state: unknown): Partial<OnboardingState> {
  const { seeded, reached, ...saved } = (state ?? {}) as Omit<Partial<OnboardingState>, "reached"> & {
    seeded?: boolean;
    reached?: OnboardingStep | "import";
  };
  // Older drafts cannot distinguish server copies from edits once seeded. The planning
  // snapshot always mixed the two, so discard it and use the server values on return.
  const edits = seeded ? EMPTY_PROFILE_EDITS : {
    birthYear: saved.birthYear || undefined,
    height: saved.height || undefined,
    weight: saved.weight || undefined,
    sex: saved.sex ?? undefined,
    experience: saved.experience ?? undefined,
    runsPerWeek: saved.runsPerWeek === 3 ? undefined : saved.runsPerWeek ?? undefined,
    injuries: saved.injuries?.length ? saved.injuries : undefined,
    planning: undefined,
  };
  return { ...saved, ...edits, ...(reached && { reached: reached === "import" ? "storico" : reached }) };
}

export function aboutFields(edits: AthleteEdits, athlete: AthleteData | null | undefined) {
  return {
    birthYear: edits.birthYear ?? String(athlete?.birth_year ?? ""),
    height: edits.height ?? String(athlete?.height_cm ?? "").replace(".", ","),
    weight: edits.weight ?? String(athlete?.weight_kg ?? "").replace(".", ","),
    sex: edits.sex === undefined ? athlete?.sex ?? null : edits.sex,
  };
}

export function runningFields(edits: AthleteEdits, athlete: AthleteData | null | undefined) {
  return {
    experience: edits.experience === undefined ? athlete?.experience ?? null : edits.experience,
    runsPerWeek: edits.runsPerWeek === undefined ? (athlete ? athlete.runs_per_week : 3) : edits.runsPerWeek,
    injuries: edits.injuries ?? athlete?.injuries ?? [],
  };
}

/** The endpoint replaces the original profile fields and merges the planning fields. */
export function runningPayload(
  edits: ProfileEdits,
  athlete: AthleteData | null | undefined,
  today: string,
) {
  if (athlete === undefined) return {};
  if (needsRunRewrite(edits)) return { errors: rewriteRunErrors(edits) };
  const planning = edits.planning ?? {};
  const weeklyEdited = planning.weeklyMinutes !== undefined;
  const recentEdited = hasRun(planning);
  const fields = runningPlanningFields(edits, athlete);
  const parsed = parsePlanningFields({
    weeklyMinutes: weeklyEdited ? fields.weeklyMinutes : "",
    recentDistance: recentEdited ? fields.recentDistance : "",
    recentDuration: recentEdited ? fields.recentDuration : "",
    recentDate: recentEdited ? fields.recentDate : "",
  }, today);
  if (!parsed.data) return { errors: parsed.errors };
  const { weekly_minutes, ...recent } = parsed.data;
  const running = runningFields(edits, athlete);
  const data: AthleteDataInput = {
    birth_year: edits.birthYear === undefined ? athlete?.birth_year ?? null : parseNumber(edits.birthYear),
    height_cm: edits.height === undefined ? athlete?.height_cm ?? null : parseNumber(edits.height),
    weight_kg: edits.weight === undefined ? athlete?.weight_kg ?? null : parseNumber(edits.weight),
    sex: aboutFields(edits, athlete).sex,
    experience: running.experience,
    runs_per_week: running.runsPerWeek,
    injuries: running.injuries,
    ...(weeklyEdited && { weekly_minutes }),
    ...(recentEdited && recent),
  };
  return { data };
}

const SAVE_ATTEMPTS = 3;

/** "Avanti" on Come corri. The PUT replaces the original profile fields, so they are read
 * first and written back only onto the version that was read: when something else saved in
 * between, read again and apply the answers on top of that. The recent run is the one
 * answer not applied blindly: changed elsewhere, both are returned as `conflict`. Only a
 * whole and valid run is ever sent or offered. */
export async function saveRunningAnswers(
  read: () => Promise<AthleteData | null | undefined>,
  write: (data: AthleteDataInput & { expected_updated_at: string | null }) => Promise<unknown>,
  today: string,
): Promise<{ saved: boolean; errors?: PlanningErrors; conflict?: RecentConflict }> {
  for (let attempt = 1; ; attempt += 1) {
    const athlete = await read();
    useOnboarding.setState(load());
    const sent = useOnboarding.getState();
    if (athlete !== undefined && needsRunRewrite(sent)) {
      const entry = readEntry(RUN_UNIT, readOldDraft());
      if (entry) box.set(noteKey(RUN_UNIT), { id: entry.id, done: true });
      useOnboarding.setState(load());
      return { saved: false, errors: rewriteRunErrors(sent) };
    }
    const result = runningPayload(sent, athlete, today);
    if (!result.data) return { saved: false, errors: result.errors };
    const conflict = hasRun(sent.planning) && recentConflict(sent.recentSeen, athlete, typedRun(sent));
    if (conflict) return { saved: false, conflict };
    try {
      await write({ ...result.data, expected_updated_at: athlete?.updated_at ?? null });
    } catch (error) {
      if (attempt < SAVE_ATTEMPTS && (error as { code?: string }).code === "profile_changed") continue;
      throw error;
    }
    useOnboarding.getState().clearProfileEdits(sent);
    return { saved: true };
  }
}

/** Field errors for "Su di te" (every field is optional; what is typed must be plausible,
 * same bounds as the server's AthleteDataIn). */
export function aboutErrors(a: Pick<OnboardingAnswers, "birthYear" | "height" | "weight">): { birthYear?: string; height?: string; weight?: string } {
  const out: { birthYear?: string; height?: string; weight?: string } = {};
  const maxYear = new Date().getFullYear() - 10;
  const year = parseNumber(a.birthYear ?? "");
  if (year !== null && (!Number.isInteger(year) || year < 1920 || year > maxYear)) out.birthYear = `Un anno tra 1920 e ${maxYear}`;
  const height = parseNumber(a.height ?? "");
  if (height !== null && (Number.isNaN(height) || height < 100 || height > 250)) out.height = "Tra 100 e 250 cm";
  const weight = parseNumber(a.weight ?? "");
  if (weight !== null && (Number.isNaN(weight) || weight < 25 || weight > 300)) out.weight = "Tra 25 e 300 kg";
  return out;
}

/** A stable key for the goal answers: the stored goal is reused only while they match. */
export function goalKey(a: Pick<OnboardingAnswers, "goalKind" | "raceName" | "raceDate" | "targetTime">): string | null {
  return a.goalKind ? [a.goalKind, a.raceName.trim(), a.raceDate, a.targetTime.trim()].join("|") : null;
}

export const DAY_NAMES = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"] as const;
export const DAY_LETTERS = ["L", "M", "M", "G", "V", "S", "D"] as const;
