"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DraftAttempt } from "@/lib/onboardingDraft";
import { parsePlanningFields, planningFields, type PlanningFields } from "@/lib/planningProfile";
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
  clearProfileEdits: () => void;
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
};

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

const order = (step: OnboardingStep) => ONBOARDING_STEPS.indexOf(step);

export const useOnboarding = create<OnboardingState>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      reached: "su-di-te",
      goalId: null,
      goalKey: null,
      draftId: null,
      draftAttempt: null,
      creditOk: false,
      finished: false,
      set: (patch) => set(patch),
      reach: (step) => set((s) => (order(step) > order(s.reached) ? { reached: step } : {})),
      remember: (patch) => set(patch),
      clearProfileEdits: () => set(EMPTY_PROFILE_EDITS),
      reset: () => set({ ...DEFAULTS, reached: "su-di-te", goalId: null, goalKey: null, draftId: null, draftAttempt: null, creditOk: false, finished: false }),
    }),
    {
      name: "passo-onboarding",
      version: 3,
      migrate: migrateOnboarding,
    }
  )
);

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
  edits: AthleteEdits & Pick<OnboardingAnswers, "planning">,
  athlete: AthleteData | null | undefined,
  today: string,
) {
  if (athlete === undefined) return {};
  const planning = edits.planning ?? {};
  const weeklyEdited = planning.weeklyMinutes !== undefined;
  const recentEdited = planning.recentDistance !== undefined ||
    planning.recentDuration !== undefined || planning.recentDate !== undefined;
  const fields = { ...planningFields(athlete), ...planning };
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
