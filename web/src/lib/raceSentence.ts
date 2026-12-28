import { toDisplayPace } from "./format";
import type { DisplayUnits } from "./settings";

export interface GoalGap {
  targetTime: string;
  /** Predicted minus target, in seconds over the whole race: positive is slower. */
  gapSeconds: number;
  distanceKm: number;
  weeksLeft: number;
  verdict: string | null;
}

/** The race screen's sentence: where today's pace stands against the target one. */
export function goalGapSentence({ targetTime, gapSeconds, distanceKm, weeksLeft, verdict }: GoalGap, units: DisplayUnits): string {
  const lead = `Obiettivo ${targetTime}.`;
  const perKm = Math.abs(gapSeconds) / distanceKm;
  // Under half a second per km is no difference anyone can run; decided per km, so both
  // units read the same verdict.
  if (perKm < 0.5) return `${lead} Oggi sei in linea con l’obiettivo.`;
  const pace = Math.round(toDisplayPace(perKm, units));
  if (gapSeconds < 0) return `${lead} Oggi sei ${pace}″/${units} più veloce del passo che serve.`;
  const when = weeksLeft > 0 ? ` in ${weeksLeft} ${weeksLeft === 1 ? "settimana" : "settimane"}` : "";
  return `${lead} Mancano ${pace}″/${units}${when}${verdict ? `: ${verdict}` : ""}.`;
}
