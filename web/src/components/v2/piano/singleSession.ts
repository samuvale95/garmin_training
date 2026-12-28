import type { SessionStep, Step, TrainingSession, ZoneBoundary } from "@/lib/types";
import { formatPaceMinSec } from "@/lib/format";
import type { DisplayUnits } from "@/lib/settings";

export type SingleKind = "lento" | "ripetute" | "soglia" | "progressivo" | "lungo";

export const SINGLE_KINDS: { value: SingleKind; label: string }[] = [
  { value: "lento", label: "Lento" },
  { value: "ripetute", label: "Ripetute" },
  { value: "soglia", label: "Soglia" },
  { value: "progressivo", label: "Progressivo" },
  { value: "lungo", label: "Lungo" },
];

export function durationsFor(kind: SingleKind): number[] {
  return kind === "lungo" ? [60, 75, 90, 120] : [30, 45, 60, 75];
}

function pace(zones: ZoneBoundary[] | null, n: number) {
  const z = zones?.find((x) => x.zone_number === n);
  if (!z || !z.pace_min_sec || !z.pace_max_sec) return null;
  return { slower_sec_per_km: Math.max(z.pace_min_sec, z.pace_max_sec), faster_sec_per_km: Math.min(z.pace_min_sec, z.pace_max_sec) };
}

function step(type: Step["type"], minutes: number, zones: ZoneBoundary[] | null, zone: number | null, note?: string): Step {
  return { type, duration_type: "time", duration_value: Math.round(minutes), target_pace: zone ? pace(zones, zone) : null, note: note ?? null };
}

/** A single run from the athlete's own pace zones (zone recalibration, `/coach/zones`):
 * without zones the steps carry no pace and the watch runs them by feel. */
export function buildSingle(kind: SingleKind, minutes: number, date: string, zones: ZoneBoundary[] | null): TrainingSession {
  const label = SINGLE_KINDS.find((k) => k.value === kind)!.label;
  let steps: SessionStep[];
  if (kind === "lento" || kind === "lungo") {
    steps = [step("interval", minutes, zones, 2, "Facile")];
  } else if (kind === "progressivo") {
    steps = [step("interval", minutes * 0.4, zones, 2, "Facile"), step("interval", minutes * 0.3, zones, 3, "Medio"), step("interval", minutes - Math.round(minutes * 0.4) - Math.round(minutes * 0.3), zones, 4, "Veloce")];
  } else {
    const work = kind === "soglia" ? 8 : 3;
    const rest = 2;
    const reps = Math.max(kind === "soglia" ? 1 : 2, Math.floor((minutes - 25) / (work + rest)));
    steps = [
      step("warmup", 15, zones, 1, "Riscaldamento"),
      { reps, steps: [step("interval", work, zones, kind === "soglia" ? 4 : 5, kind === "soglia" ? "Soglia" : "Ripetuta"), step("recovery", rest, zones, null, "Recupero")] },
      step("cooldown", 10, zones, 1, "Defaticamento"),
    ];
  }
  return { date, sport: "running", title: `${label} ${minutes}′`, description: null, steps };
}

/** "45′ a 5:40–5:55, zona 2." or "45′ a sensazione." */
export function singleNote(kind: SingleKind, minutes: number, zones: ZoneBoundary[] | null, units: DisplayUnits = "km"): string {
  const zone = kind === "soglia" ? 4 : kind === "ripetute" ? 5 : kind === "progressivo" ? null : 2;
  const p = zone ? pace(zones, zone) : null;
  const what = kind === "progressivo" ? "da facile a veloce" : p ? `a ${formatPaceMinSec(p.faster_sec_per_km, units)}–${formatPaceMinSec(p.slower_sec_per_km, units)}/${units}, zona ${zone}` : "a sensazione";
  return `${minutes}′ ${what}. Le altre sedute non cambiano.`;
}
