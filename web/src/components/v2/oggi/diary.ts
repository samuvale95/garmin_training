import { toMinutes } from "@/lib/fuelMoment";
import type { FoodEntry, MealSlot } from "@/lib/types";
import type { DiarioVM } from "./Cibo";

const MEAL_OPTION: Record<string, string> = { colazione: "colazione", pranzo: "pranzo", spuntino: "spuntino", merenda: "spuntino", cena: "cena" };

const minutesOf = (iso: string) => {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
const grams = (v: number) => `${Math.round(v)} g carbo`;

/** The diary rows: each logged entry goes to the meal slot nearest in time (the API
 * stores no meal type); slots with nothing logged link to "Segna un pasto". */
export function diaryRows(meals: readonly MealSlot[], entries: readonly FoodEntry[], date: string): DiarioVM["rows"] {
  const slots = meals.filter((m) => toMinutes(m.clock) != null);
  if (slots.length === 0) {
    return entries.map((e) => ({ key: String(e.id), label: e.description ?? "Pasto", sub: clock(e.logged_at), value: e.carb_g != null ? grams(e.carb_g) : "—" }));
  }
  const bySlot = new Map<string, FoodEntry[]>();
  for (const e of entries) {
    const at = minutesOf(e.logged_at);
    const best = slots.reduce((a, b) => (Math.abs(toMinutes(b.clock)! - at) < Math.abs(toMinutes(a.clock)! - at) ? b : a));
    bySlot.set(best.key, [...(bySlot.get(best.key) ?? []), e]);
  }
  return slots.map((m) => {
    const list = bySlot.get(m.key) ?? [];
    const carb = list.reduce((a, e) => a + (e.carb_g ?? 0), 0);
    const option = MEAL_OPTION[m.name.toLowerCase()] ?? MEAL_OPTION[m.key.toLowerCase()];
    return list.length
      ? { key: m.key, label: m.name, sub: [clock(list[0].logged_at), ...list.map((e) => e.description).filter(Boolean)].join(" · "), value: grams(carb) }
      : { key: m.key, label: m.name, sub: "Da segnare", value: "—", href: `/today/cibo?date=${date}${option ? `&meal=${option}` : ""}` };
  });
}
