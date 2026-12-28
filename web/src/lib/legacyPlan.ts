import { downloadText, serializePlanToYaml } from "./planYaml";
import { DEVICE_STORE_KEY, LEGACY_EMBEDDED_KEY, LEGACY_OWNER_KEY, LEGACY_PLAN_KEY } from "./storageKeys";
import type { RaceGoal, TrainingSession } from "./types";

type LegacyPlan = { sessions?: TrainingSession[]; goal?: RaceGoal | null; yamlText?: string };

function rawCopies(storage: Storage): string[] {
  return [...new Set([storage.getItem(LEGACY_PLAN_KEY), storage.getItem(LEGACY_EMBEDDED_KEY)])]
    .filter((raw): raw is string => raw !== null);
}

export function legacyPlanStatus(storage: Storage, owner: string | null | undefined): "owned" | "hidden" | "none" {
  if (!rawCopies(storage).length) return "none";
  return owner && storage.getItem(LEGACY_OWNER_KEY) === owner ? "owned" : "hidden";
}

function parseLegacyPlan(raw: string): LegacyPlan | null {
  try {
    const plan = JSON.parse(raw) as LegacyPlan | null;
    return plan && (Array.isArray(plan.sessions) || typeof plan.yamlText === "string") ? plan : null;
  } catch {
    return null;
  }
}

export function readLegacyPlans(storage: Storage, owner: string | null | undefined): LegacyPlan[] {
  if (legacyPlanStatus(storage, owner) !== "owned") return [];
  return rawCopies(storage).map(parseLegacyPlan).filter((plan): plan is LegacyPlan => plan !== null);
}

function downloadCopies(copies: string[]): void {
  if (copies.length === 1) {
    const [raw] = copies;
    const plan = parseLegacyPlan(raw);
    const yaml = plan?.sessions?.length ? serializePlanToYaml(plan.sessions, plan.goal) : plan?.yamlText;
    if (yaml) {
      // The YAML opens in the existing importer. The comment keeps the complete snapshot
      // (original source, edits and metadata) even when the file format has fewer fields.
      const backup = `${yaml.trimEnd()}\n# Copia originale di Passo\n# ${JSON.stringify(raw)}\n`;
      if (new TextEncoder().encode(backup).length <= 2_000_000) {
        downloadText(backup, "passo-piano-recuperato.yaml");
        return;
      }
    }
    downloadText(raw, "passo-piano-recuperato.json", "application/json");
  } else {
    downloadText(JSON.stringify(copies, null, 2), "passo-piani-recuperati.json", "application/json");
  }
}

export function downloadLegacyPlan(storage: Storage, owner: string | null | undefined): void {
  if (legacyPlanStatus(storage, owner) === "owned") downloadCopies(rawCopies(storage));
}

export function hasUnownedLegacyPlan(storage: Storage): boolean {
  return !storage.getItem(LEGACY_OWNER_KEY) && rawCopies(storage).length > 0;
}

/** The signed-out device can explicitly save an archive with no recorded account.
 * Copies with a known owner are available only after signing in as that owner. */
export function downloadUnownedLegacyPlan(storage: Storage): void {
  if (hasUnownedLegacyPlan(storage)) downloadCopies(rawCopies(storage));
}

/** Remove the old embedded value first, so a later storage save cannot recover it again. */
export function discardLegacyPlan(storage: Storage): void {
  const rawDevice = storage.getItem(DEVICE_STORE_KEY);
  if (rawDevice) {
    let device: { state?: { plan?: unknown } } | undefined;
    try {
      device = JSON.parse(rawDevice) ?? undefined;
    } catch {
      // Unreadable device settings are independent of the recoverable snapshots.
    }
    if (device?.state?.plan) {
      delete device.state.plan;
      storage.setItem(DEVICE_STORE_KEY, JSON.stringify(device));
    }
  }
  storage.removeItem(LEGACY_PLAN_KEY);
  storage.removeItem(LEGACY_EMBEDDED_KEY);
  storage.removeItem(LEGACY_OWNER_KEY);
}

/** Match the importable contents, regardless of DB ids, origin or program. Each stored
 * session covers at most one copy of the same session in the local plan. */
export function missingLegacySessions(local: TrainingSession[], server: TrainingSession[]): TrainingSession[] {
  const counts = new Map<string, number>();
  for (const session of server) {
    const key = serializePlanToYaml([session]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return local.filter((session) => {
    const key = serializePlanToYaml([session]);
    const count = counts.get(key) ?? 0;
    if (count) counts.set(key, count - 1);
    return count === 0;
  });
}
