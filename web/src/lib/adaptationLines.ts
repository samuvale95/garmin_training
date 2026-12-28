import { formatShortDate } from "./format";
import type { Adaptation } from "./types";

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const weekday = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString("it-IT", { weekday: "long" });

/** The lines of the proposal card in Oggi. New weeks of a program replace nothing, and
 * span more than one week: they are told by date. */
export function adaptationLines(adaptation: Adaptation): string[] {
  if (adaptation.events[0]?.kind === "rinnovo")
    return [adaptation.events[0].message, ...adaptation.changes.map((c) => `${capital(formatShortDate(c.date))}: ${c.after.join(", ")}`)];
  return adaptation.changes.map((c) => `${capital(weekday(c.date))}: ${c.after.join(", ") || "riposo"} invece di ${c.before.join(", ") || "riposo"}. ${c.reason}`);
}
