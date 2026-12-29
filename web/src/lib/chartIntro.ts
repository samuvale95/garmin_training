/** Oggi's chart runs through itself once on this device, to show that it can be read,
 * and never again: the mark is a device preference and survives signing out. */

export const CHART_INTRO_KEY = "passo-chart-intro";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

const browser = (): Storage | null => (typeof window === "undefined" ? null : window.localStorage);

/** True also when nothing can be remembered: better never than at every visit. */
export function chartIntroSeen(storage?: Storage | null): boolean {
  try {
    const s = storage === undefined ? browser() : storage;
    return !s || s.getItem(CHART_INTRO_KEY) === "1";
  } catch {
    return true;
  }
}

export function markChartIntroSeen(storage?: Storage | null): void {
  try {
    (storage === undefined ? browser() : storage)?.setItem(CHART_INTRO_KEY, "1");
  } catch {
    // Blocked or full storage.
  }
}
