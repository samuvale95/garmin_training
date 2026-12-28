import assert from "node:assert/strict";
import { test } from "node:test";

import type { AthleteData } from "@/lib/types";
import { aboutFields, migrateOnboarding, runningPayload } from "./onboardingStore";

const today = "2026-12-27";
const server: AthleteData = {
  birth_year: 1990,
  height_cm: 178.5,
  weight_kg: 72,
  sex: "uomo",
  experience: "1_3_anni",
  runs_per_week: 4,
  injuries: [],
  weekly_minutes: 120,
  recent_distance_km: 10,
  recent_seconds: 3000,
  recent_date: "2026-12-01",
  updated_at: null,
};
const profile = {
  birth_year: 1990, height_cm: 178.5, weight_kg: 72, sex: "uomo",
  experience: "1_3_anni", runs_per_week: 4, injuries: [],
};

test("Come corri saves edited weekly minutes and leaves the recent run out of the PUT", () => {
  const draft = { planning: { weeklyMinutes: "150" } };
  assert.deepEqual(runningPayload(draft, server, today).data, { ...profile, weekly_minutes: 150 });
});

test("Come corri saves recent-run edits as a group with their original base", () => {
  const partial = { planning: { recentDuration: "51:30" } };
  assert.ok(runningPayload(partial, server, today).errors?.recentDuration);
  const draft = { ...partial, recentSeen: { recentDistance: "10", recentDuration: "50:00", recentDate: "2026-12-01" } };
  assert.deepEqual(runningPayload(draft, server, today).data, {
    ...profile,
    recent_distance_km: 10,
    recent_seconds: 3090,
    recent_date: "2026-12-01",
  });
  assert.equal(runningPayload(draft, null, today).data?.recent_distance_km, 10);
  const clear = { planning: { recentDistance: "", recentDuration: "", recentDate: "", weeklyMinutes: "" } };
  assert.deepEqual(runningPayload(clear, server, today).data, {
    ...profile,
    weekly_minutes: null,
    recent_distance_km: null,
    recent_seconds: null,
    recent_date: null,
  });
});

test("no profile response blocks the PUT and edits made before loading still win after loading", () => {
  const draft = { birthYear: "1993", height: "", planning: { weeklyMinutes: "0" } };
  assert.equal(runningPayload(draft, undefined, today).data, undefined);
  assert.deepEqual(aboutFields(draft, server), { birthYear: "1993", height: "", weight: "72", sex: "uomo" });
  assert.deepEqual(runningPayload(draft, server, today).data, {
    ...profile, birth_year: 1993, height_cm: null, weekly_minutes: 0,
  });
});

test("older snapshots cannot send stale profile values or inferred nulls", () => {
  const legacyPlanning = { weeklyMinutes: "150", recentDistance: "", recentDuration: "", recentDate: "" };
  const draft = migrateOnboarding({
    reached: "import", seeded: true, birthYear: "1980", height: "170", planning: legacyPlanning,
    goalKind: "mezza", draftId: "draft",
  });
  assert.equal(draft.reached, "storico");
  assert.equal(draft.goalKind, "mezza");
  assert.equal(draft.draftId, "draft");
  assert.deepEqual(runningPayload(draft, server, today).data, profile);

  const unseeded = migrateOnboarding({ seeded: false, birthYear: "1985", height: "", runsPerWeek: 3, planning: legacyPlanning });
  assert.deepEqual(runningPayload(unseeded, server, today).data, { ...profile, birth_year: 1985 });
});
