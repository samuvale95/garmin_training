"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AthleteData, AthleteDataInput, AthleteExperience, AthleteInjury, AthleteSex } from "@/lib/types";

/** The first-run flow, in order. Slugs are the routes under /onboarding. */
export const ONBOARDING_STEPS = ["su-di-te", "come-corri", "orologio", "import", "strava", "obiettivo", "livello", "generazione", "pronto"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** "Passo N di 5" for each step (the watch, its history and Strava share step 3, as in
 * the mock-up); null for the loaders and the summary. */
export const STEP_NUMBER: Record<OnboardingStep, number | null> = {
  "su-di-te": 1,
  "come-corri": 2,
  orologio: 3,
  import: 3,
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

export interface OnboardingAnswers {
  birthYear: string;
  height: string;
  weight: string;
  sex: AthleteSex | null;
  experience: AthleteExperience | null;
  /** 2 stands for the "1–2" chip, 5 for "5+". */
  runsPerWeek: number | null;
  injuries: AthleteInjury[];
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
  /** Set once the plan is active: the flow is over. */
  finished: boolean;
  /** Seeded once from GET /profile/athlete (a returning user keeps their answers). */
  seeded: boolean;
  set: (patch: Partial<OnboardingAnswers>) => void;
  reach: (step: OnboardingStep) => void;
  remember: (patch: Partial<Pick<OnboardingState, "goalId" | "goalKey" | "draftId" | "finished">>) => void;
  seedFromProfile: (athlete: AthleteData | null) => void;
  reset: () => void;
}

const DEFAULTS: OnboardingAnswers = {
  birthYear: "",
  height: "",
  weight: "",
  sex: null,
  experience: null,
  runsPerWeek: 3,
  injuries: [],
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
      finished: false,
      seeded: false,
      set: (patch) => set(patch),
      reach: (step) => set((s) => (order(step) > order(s.reached) ? { reached: step } : {})),
      remember: (patch) => set(patch),
      seedFromProfile: (athlete) =>
        set((s) => {
          if (s.seeded) return {};
          if (!athlete) return { seeded: true };
          return {
            seeded: true,
            birthYear: athlete.birth_year != null ? String(athlete.birth_year) : s.birthYear,
            height: athlete.height_cm != null ? String(Math.round(athlete.height_cm)) : s.height,
            weight: athlete.weight_kg != null ? String(athlete.weight_kg).replace(".", ",") : s.weight,
            sex: athlete.sex ?? s.sex,
            experience: athlete.experience ?? s.experience,
            runsPerWeek: athlete.runs_per_week ?? s.runsPerWeek,
            injuries: athlete.injuries.length ? athlete.injuries : s.injuries,
          };
        }),
      reset: () => set({ ...DEFAULTS, reached: "su-di-te", goalId: null, goalKey: null, draftId: null, finished: false, seeded: false }),
    }),
    { name: "passo-onboarding", version: 1 }
  )
);

/** "72,5" or "72.5" → 72.5; "" → null; anything else → NaN (caller validates). */
export function parseNumber(raw: string): number | null {
  const trimmed = raw.trim().replace(",", ".");
  if (!trimmed) return null;
  return /^\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** The answers as the PUT /profile/athlete body. Unanswered questions stay null. */
export function athleteBody(a: OnboardingAnswers): AthleteDataInput {
  const runs = a.runsPerWeek;
  return {
    birth_year: parseNumber(a.birthYear),
    height_cm: parseNumber(a.height),
    weight_kg: parseNumber(a.weight),
    sex: a.sex,
    experience: a.experience,
    runs_per_week: runs,
    injuries: a.injuries,
  };
}

/** Field errors for "Su di te" (every field is optional; what is typed must be plausible,
 * same bounds as the server's AthleteDataIn). */
export function aboutErrors(a: Pick<OnboardingAnswers, "birthYear" | "height" | "weight">): { birthYear?: string; height?: string; weight?: string } {
  const out: { birthYear?: string; height?: string; weight?: string } = {};
  const maxYear = new Date().getFullYear() - 10;
  const year = parseNumber(a.birthYear);
  if (year !== null && (!Number.isInteger(year) || year < 1920 || year > maxYear)) out.birthYear = `Un anno tra 1920 e ${maxYear}`;
  const height = parseNumber(a.height);
  if (height !== null && (Number.isNaN(height) || height < 100 || height > 250)) out.height = "Tra 100 e 250 cm";
  const weight = parseNumber(a.weight);
  if (weight !== null && (Number.isNaN(weight) || weight < 25 || weight > 300)) out.weight = "Tra 25 e 300 kg";
  return out;
}

/** A stable key for the goal answers: the stored goal is reused only while they match. */
export function goalKey(a: Pick<OnboardingAnswers, "goalKind" | "raceName" | "raceDate" | "targetTime">): string | null {
  return a.goalKind ? [a.goalKind, a.raceName.trim(), a.raceDate, a.targetTime.trim()].join("|") : null;
}

export const DAY_NAMES = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"] as const;
export const DAY_LETTERS = ["L", "M", "M", "G", "V", "S", "D"] as const;
