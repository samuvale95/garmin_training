import type { FoodRowVM } from "@/components/v2/oggi/viewModel";
import type { FoodEntry } from "@/lib/types";
import type { DiarioNewVM } from "./DiarioNew";
import type { DayVM, PastoActions } from "./model";

/** Dati finti, gli stessi di /dev/screens/oggi (pasto, diario, cibo). */
const DATE = "2026-05-13";

export const TEXT = "Pasta al pomodoro e un’insalata";

export const ENTRY: FoodEntry = {
  id: 1,
  date: DATE,
  logged_at: `${DATE}T12:40:00`,
  source: "text",
  description: TEXT,
  kcal: 620,
  carb_g: 85,
  protein_g: 18,
  fat_g: 14,
  confidence: "medium",
  corrected: false,
  portion: 1,
  image_url: null,
};

export const UNREAD: FoodEntry = { ...ENTRY, kcal: null, carb_g: null, protein_g: null, fat_g: null, confidence: null };

export const DAY: DayVM = {
  carb: { before: 147, target: [300, 360] },
  protein: { before: 82, target: [110, 130] },
};

export const DIARY: DiarioNewVM = {
  dateLabel: "Mercoledì 13",
  carb: { logged: 147, target: [300, 360] },
  protein: { logged: 82, target: [110, 130] },
  rows: [
    { key: "c", label: "Colazione", sub: "07:00 · Pane, miele e una banana", value: "62 g carbo" },
    { key: "p", label: "Pranzo", sub: "12:40 · Pasta al pomodoro e un’insalata", value: "85 g carbo" },
    { key: "s", label: "Spuntino", sub: "Da segnare", value: "—", href: "/dev/screens/cibo-nuovo?stato=vuoto" },
    { key: "d", label: "Cena", sub: "Da segnare", value: "—", href: "/dev/screens/cibo-nuovo?stato=vuoto" },
  ],
  history: { values: [310, 352, 280, 371, 340, 362, 318, 349, 366, 296, 336, 354, 371, 147], labels: ["14 gg", "oggi"] },
  loading: false,
  error: false,
};

export const FOOD: FoodRowVM[] = [
  { key: "pre", label: "7:00, colazione", sub: "Pane e miele, una banana", value: "40 g di carboidrati" },
  { key: "during", label: "Durante", sub: "Sotto i 75 minuti non serve altro", value: "Acqua" },
  { key: "post", label: "8:45, spuntino", sub: "Yogurt greco e frutta", value: "25 g di proteine" },
];

export const ADVICE = "Giorno di qualità: carboidrati alti, circa 6 g per kg.";

export const STATE_LABEL = {
  vuoto: "Da scrivere",
  attesa: "Sto stimando",
  stima: "Stima pronta",
  "non-riuscita": "Stima non riuscita",
  "errore-stima": "Errore di rete",
  "errore-salva": "Errore al salvataggio",
  salvato: "Salvato",
  foglio: "Foglio Cibo di oggi",
  diario: "Diario",
  "diario-attesa": "Diario in caricamento",
  "diario-errore": "Diario con errore",
} as const;

export type StateId = keyof typeof STATE_LABEL;
export const STATE_IDS = Object.keys(STATE_LABEL) as StateId[];

const wait = <T,>(v: T, ms: number) => new Promise<T>((resolve) => setTimeout(() => resolve(v), ms));
const fail = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error("finto")), ms));

/** Azioni finte; in due stati falliscono, per vedere i messaggi. */
export function fakeActions(state: StateId): PastoActions {
  const estimateFails = state === "errore-stima";
  const storeFails = state === "errore-salva";
  return {
    describe: (text) => (estimateFails ? fail(700) : wait({ ...ENTRY, description: text }, 900)),
    photo: () => (estimateFails ? fail(700) : wait({ ...ENTRY, source: "photo" }, 900)),
    save: () => (storeFails ? fail(500) : wait(undefined, 500)),
    discard: () => (storeFails ? fail(400) : wait(undefined, 400)),
  };
}
