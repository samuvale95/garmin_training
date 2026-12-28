import type { WeekSummary } from "./types";

/** What "Condividi" sends from the celebration: a first week is not "1 settimane". */
export function shareText(figures: string, streak: number): string {
  return `Settimana completa: ${figures}${streak > 1 ? ` ${streak} settimane di fila.` : ""}`;
}

/** The week to celebrate: every planned session done. Other activities are counted in the
 * summary, but never complete a week. */
export function completedWeek(ws: WeekSummary | null | undefined): { done: number; planned: number; minutes: number } | null {
  if (!ws || !ws.planned_sessions || !(ws.planned_sessions_done >= ws.planned_sessions)) return null;
  return { done: ws.planned_sessions_done, planned: ws.planned_sessions, minutes: ws.done_minutes };
}
