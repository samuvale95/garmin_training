import type { FoodEntry } from "@/lib/types";

export type Nutrient = "carb" | "protein" | "kcal";
export type MealKey = "colazione" | "pranzo" | "spuntino" | "cena";

export const MEALS: readonly { value: MealKey; label: string }[] = [
  { value: "colazione", label: "Colazione" },
  { value: "pranzo", label: "Pranzo" },
  { value: "spuntino", label: "Spuntino" },
  { value: "cena", label: "Cena" },
];

export const NUTRIENT: Record<Nutrient, { short: string; name: string; unit: string; spoken: string; step: number; pxPerStep: number; max: number }> = {
  carb: { short: "Carbo", name: "Carboidrati", unit: "grammi", spoken: "grammi", step: 1, pxPerStep: 3, max: 999 },
  protein: { short: "Proteine", name: "Proteine", unit: "grammi", spoken: "grammi", step: 1, pxPerStep: 3, max: 999 },
  kcal: { short: "Energia", name: "Energia", unit: "kcal", spoken: "chilocalorie", step: 10, pxPerStep: 4, max: 9999 },
};

/** Stessa forma di `PastoActions` in components/v2/oggi/Cibo. */
export interface PastoActions {
  describe: (text: string) => Promise<FoodEntry>;
  photo: (file: File) => Promise<FoodEntry>;
  save: (entry: FoodEntry, fields: { carb_g: number | null; protein_g: number | null; kcal: number | null } | null) => Promise<void>;
  discard: (entry: FoodEntry) => Promise<void>;
}

/** Quanto c'è già oggi, escluso il pasto che si sta segnando, e l'obiettivo del giorno. */
export interface DayMacro {
  before: number;
  target: [number, number] | null;
}

export interface DayVM {
  carb: DayMacro;
  protein: DayMacro;
}

export const parse = (v: string) => {
  const n = Number(v.replace(",", "."));
  return v.trim() === "" || !Number.isFinite(n) || n < 0 ? null : n;
};

export const show = (v: number | null | undefined) => (v == null ? "" : String(Math.round(v)));

/** Il pasto nominato in un testo ("7:00, colazione"). */
export function mealIn(text: string): MealKey | null {
  const found = /colazione|pranzo|spuntino|merenda|cena/i.exec(text)?.[0].toLowerCase();
  if (!found) return null;
  return found === "merenda" ? "spuntino" : (found as MealKey);
}

/** Il nutriente nominato in un valore ("40 g di carboidrati"). */
export function nutrientIn(text: string): Nutrient | null {
  if (/carbo/i.test(text)) return "carb";
  if (/protein/i.test(text)) return "protein";
  if (/kcal/i.test(text)) return "kcal";
  return null;
}

/** Solo quanto manca, per l'allenamento: nessun giudizio su ciò che è in più. */
export function missingLine(day: DayVM, carb: number, protein: number): string | null {
  const parts: string[] = [];
  let known = false;
  for (const [macro, total, word] of [
    [day.carb, carb, "carboidrati"],
    [day.protein, protein, "proteine"],
  ] as const) {
    if (!macro.target) continue;
    known = true;
    const left = Math.round(macro.target[0] - total);
    if (left > 0) parts.push(`${left} g di ${word}`);
  }
  if (!known) return null;
  return parts.length ? `Per l’allenamento mancano ancora ${parts.join(" e ")}.` : "Hai quello che serve per l’allenamento di oggi.";
}
