import { parseGoalTargetTime } from "./goalTargetTime";
import { formatTargetTime } from "./raceGoal";
import type { AthleteData, AthleteDataInput, AthleteSex } from "./types";

export type DeclaredTraining = Pick<AthleteData, "weekly_minutes" | "recent_distance_km" | "recent_seconds" | "recent_date">;

export interface PlanningFields {
  weeklyMinutes: string;
  recentDistance: string;
  recentDuration: string;
  recentDate: string;
}

export type PlanningErrors = Partial<Record<keyof PlanningFields, string>>;

export function planningFields(data: DeclaredTraining | null | undefined): PlanningFields {
  return {
    weeklyMinutes: String(data?.weekly_minutes ?? "").replace(".", ","),
    recentDistance: String(data?.recent_distance_km ?? "").replace(".", ","),
    recentDuration: data?.recent_seconds == null ? "" : formatTargetTime(data.recent_seconds),
    recentDate: data?.recent_date ?? "",
  };
}

function decimal(raw: string): number | null {
  const value = raw.trim().replace(",", ".");
  if (!value) return null;
  return /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ? Number(value) : NaN;
}

export function parsePlanningFields(fields: PlanningFields, today: string):
  { data: DeclaredTraining; errors?: never } | { data?: never; errors: PlanningErrors } {
  const weekly = decimal(fields.weeklyMinutes);
  const distance = decimal(fields.recentDistance);
  const duration = fields.recentDuration.trim();
  const day = fields.recentDate || null;
  const seconds = parseGoalTargetTime(duration);
  const errors: PlanningErrors = {};

  if (weekly !== null && (!Number.isFinite(weekly) || weekly < 0 || weekly > 3000)) {
    errors.weeklyMinutes = "Inserisci da 0 a 3000 minuti.";
  }
  if (distance !== null || duration || day) {
    if (distance === null || !Number.isFinite(distance) || distance < 0.4 || distance > 100) {
      errors.recentDistance = "Inserisci una distanza tra 0,4 e 100 km.";
    }
    if (seconds === null || seconds < 60 || seconds > 100_000) {
      errors.recentDuration = "Usa mm:ss o h:mm:ss, da 1:00 a 27:46:40.";
    } else if (distance !== null && !errors.recentDistance && (seconds / distance < 120 || seconds / distance > 1200)) {
      errors.recentDuration = "Controlla tempo e distanza. Il passo deve essere tra 2:00 e 20:00 min/km.";
    }
    const date = new Date(day + "T00:00:00Z");
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "0001-01-01" ||
        !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day || day > today) {
      errors.recentDate = "Inserisci una data valida, fino a oggi.";
    }
  }

  if (Object.keys(errors).length) return { errors };
  return { data: { weekly_minutes: weekly, recent_distance_km: distance, recent_seconds: seconds, recent_date: day } };
}

interface PersonalDataFields extends PlanningFields {
  birthYear: string;
  height: string;
  weight: string;
  sex: AthleteSex | null;
}

function personalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  return trimmed ? Number(trimmed.replace(",", ".")) : null;
}

export function personalDataPayload(
  fields: PersonalDataFields,
  athlete: AthleteData | null,
  today: string,
  year: number,
) {
  const birth = personalNumber(fields.birthYear);
  const height = personalNumber(fields.height);
  const weight = personalNumber(fields.weight);
  const maxYear = year - 10;
  const errors: { birth?: string; height?: string; weight?: string } = {};
  if (birth !== null && (!Number.isInteger(birth) || birth < 1920 || birth > maxYear)) errors.birth = `Un anno tra 1920 e ${maxYear}`;
  if (height !== null && !(height >= 100 && height <= 250)) errors.height = "Tra 100 e 250 cm";
  if (weight !== null && !(weight >= 25 && weight <= 300)) errors.weight = "Tra 25 e 300 kg";

  const planning = parsePlanningFields(fields, today);
  if (Object.keys(errors).length || !planning.data) return { errors, planningErrors: planning.errors };

  const data: AthleteDataInput = {
    experience: athlete?.experience ?? null,
    runs_per_week: athlete?.runs_per_week ?? null,
    injuries: athlete?.injuries ?? [],
    birth_year: birth,
    height_cm: height,
    weight_kg: weight,
    sex: fields.sex,
    ...planning.data,
  };
  return { data, errors };
}
