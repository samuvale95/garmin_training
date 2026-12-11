import type { Credits } from "@/lib/types";
import type { PlanCredit } from "./ProgramScreens";
import { dayMonth } from "./sessionInfo";
import { toDateKey } from "@/lib/sessionVisuals";

const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

/** The custom-plan allowance as the Piano screens show it (mock-up `nuovo`/`nuovo_finito`).
 * `resetsAt` (from a 429 body) marks it spent even if the cached count lags. */
export function planCredit(credits: Credits | undefined, resetsAt?: string | null, now = new Date()): PlanCredit | null {
  if (!credits) return null;
  const { plan, unlimited } = credits;
  const left = unlimited ? plan.limit : Math.max(0, plan.limit - plan.used);
  const back = dayMonth(toDateKey(new Date(resetsAt ?? plan.resets_at)));
  const spent = !unlimited && (left === 0 || !!resetsAt);
  return {
    left: spent ? 0 : left,
    limit: plan.limit,
    when: spent ? `torna il ${back}` : `a ${MONTHS[now.getMonth()]}`,
    exhaustedLabel: spent ? `Torna disponibile il ${back}` : null,
  };
}
