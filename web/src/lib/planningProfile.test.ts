import assert from "node:assert/strict";
import { test } from "node:test";

import { parsePlanningFields, personalDataPayload, planningFields } from "./planningProfile";

const today = "2026-12-27";
const entered = {
  weeklyMinutes: "150,5",
  recentDistance: "21,0975",
  recentDuration: "1:38:05",
  recentDate: "2026-12-01",
};

test("planning fields save in API units and reload without rounding", () => {
  const { data } = parsePlanningFields(entered, today);
  assert.deepEqual(data, {
    weekly_minutes: 150.5,
    recent_distance_km: 21.0975,
    recent_seconds: 5885,
    recent_date: "2026-12-01",
  });
  assert.deepEqual(planningFields(data), entered);
});

test("blank fields clear saved values, and zero running minutes is valid", () => {
  const blank = planningFields(null);
  assert.deepEqual(parsePlanningFields(blank, today).data, {
    weekly_minutes: null, recent_distance_km: null, recent_seconds: null, recent_date: null,
  });
  assert.equal(parsePlanningFields({ ...blank, weeklyMinutes: "0" }, today).data?.weekly_minutes, 0);
});

test("invalid inputs cannot produce a save payload", () => {
  const cases = [
    ["weeklyMinutes", "3000,1"], ["weeklyMinutes", "-1"], ["weeklyMinutes", "Infinity"],
    ["recentDistance", "0,39"], ["recentDistance", "101"], ["recentDistance", ""],
    ["recentDuration", "59"], ["recentDuration", "00:59"], ["recentDuration", "27:46:41"],
    ["recentDuration", "10:00"], ["recentDuration", "9:00:00"], ["recentDuration", ""],
    ["recentDate", "2026-12-28"], ["recentDate", "2026-02-31"], ["recentDate", ""],
  ] as const;
  for (const [field, value] of cases) {
    const result = parsePlanningFields({ ...entered, [field]: value }, today);
    assert.ok(result.errors?.[field], `${field}: ${value}`);
    assert.equal(result.data, undefined);
  }
});

test("Dati personali sends the edited weight with the saved onboarding answers and recent run", () => {
  const athlete = {
    birth_year: 1990, height_cm: 178.5, weight_kg: 72, sex: "uomo",
    experience: "1_3_anni", runs_per_week: 4, injuries: ["piede"],
    weekly_minutes: 150.5, recent_distance_km: 21.0975, recent_seconds: 5885,
    recent_date: "2026-12-01", updated_at: null,
  } as const;
  const { updated_at: updatedAt, ...profile } = athlete;
  const saved = { ...profile, injuries: [...athlete.injuries], updated_at: updatedAt };
  const fields = {
    birthYear: "1990", height: "178,5", weight: "73,5", sex: "uomo" as const,
    ...planningFields(saved),
  };
  assert.deepEqual(personalDataPayload(fields, saved, today, 2026).data, { ...profile, weight_kg: 73.5 });
  const invalid = personalDataPayload({ ...fields, height: "abc", recentDistance: "" }, saved, today, 2026);
  assert.equal(invalid.data, undefined);
  assert.ok(invalid.errors.height);
  assert.ok(invalid.planningErrors?.recentDistance);
});
