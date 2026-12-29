import type { MealKey, Nutrient } from "./model";

/** Ogni nutriente ha una forma oltre al colore: rombo, triangolo, cerchio. */
export function NutrientMark({ nutrient, size = 11 }: { nutrient: Nutrient; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="currentColor" aria-hidden="true" focusable="false" style={{ flex: "none" }}>
      {nutrient === "carb" && <path d="M6 0l6 6-6 6-6-6z" />}
      {nutrient === "protein" && <path d="M6 .8L12 11.2H0z" />}
      {nutrient === "kcal" && <circle cx="6" cy="6" r="5.6" />}
    </svg>
  );
}

const MEAL_PATHS: Record<MealKey | "durante", string> = {
  colazione: "M3 17h18M6.5 17a5.5 5.5 0 0 1 11 0M12 7V4.5M5.5 10.5L4 9M18.5 10.5L20 9M7 21h10",
  pranzo: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8",
  spuntino: "M12 8c-2-1.800-7-1.500-7 4 0 4 2.500 8 5 8 1 0 1.200-.600 2-.600s1 .600 2 .600c2.500 0 5-4 5-8 0-5.500-5-5.800-7-4zM12 8c0-2.500 1.200-4.500 3.500-5",
  cena: "M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z",
  durante: "M12 3c3.500 4.500 6 7.800 6 11a6 6 0 0 1-12 0c0-3.200 2.500-6.500 6-11z",
};

export function MealIcon({ meal, size = 22 }: { meal: MealKey | "durante"; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flex: "none" }}>
      <path d={MEAL_PATHS[meal]} />
    </svg>
  );
}
