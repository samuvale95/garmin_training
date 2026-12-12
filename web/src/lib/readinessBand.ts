/** Garmin training-readiness score bands (0-100): what the number means. */
export const READINESS_BANDS: { upper: number; label: string; meaning: string }[] = [
  { upper: 25, label: "molto bassa", meaning: "il corpo non ha recuperato: oggi allenarsi costa più di quanto renda" },
  { upper: 50, label: "bassa", meaning: "si può muoversi, ma non è la giornata per cercare la seduta dura" },
  { upper: 75, label: "media", meaning: "il piano regge, senza cercare di strafare" },
  { upper: 101, label: "alta", meaning: "il corpo è pronto: se c'è una seduta impegnativa, è oggi" },
];

export function readinessBand(score: number) {
  return READINESS_BANDS.find((band) => score < band.upper) ?? READINESS_BANDS[READINESS_BANDS.length - 1];
}
