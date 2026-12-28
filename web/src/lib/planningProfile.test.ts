import assert from "node:assert/strict";
import { test } from "node:test";

import { editPersonalRun, keepPersonalRun, parsePlanningFields, personalConflict, personalDataPayload, personalFields, personalForm, planningFields } from "./planningProfile";
import { mergeForm } from "./storedForm";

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
  const saved = { ...profile, injuries: [...athlete.injuries], updated_at: "v7" };
  const fields = {
    birthYear: "1990", height: "178,5", weight: "73,5", sex: "uomo" as const,
    ...planningFields(saved),
  };
  assert.deepEqual(personalDataPayload(fields, saved, today, 2026).data,
    { ...profile, weight_kg: 73.5, expected_updated_at: "v7" });
  assert.equal(personalDataPayload(fields, null, today, 2026).data?.expected_updated_at, null);
  assert.equal(updatedAt, null);
  const invalid = personalDataPayload({ ...fields, height: "abc", recentDistance: "" }, saved, today, 2026);
  assert.equal(invalid.data, undefined);
  assert.ok(invalid.errors.height);
  assert.ok(invalid.planningErrors?.recentDistance);
});

test("Dati personali never mixes a corrected run with one saved elsewhere, and asks", () => {
  const read = {
    birth_year: 1990, height_cm: 178, weight_kg: 72, sex: "uomo" as const, experience: null, runs_per_week: 4,
    injuries: [], weekly_minutes: 120, recent_distance_km: 5, recent_seconds: 1500, recent_date: "2026-12-01",
    updated_at: "v1",
  };
  const newer = { ...read, weight_kg: 70, recent_distance_km: 10, recent_seconds: 3000, recent_date: "2026-12-20", updated_at: "v2" };
  const base = personalForm(read);
  const typed = editPersonalRun(base, "recentDuration", "24:00", read);
  // The form takes what the server says now, under what was typed.
  const merged = mergeForm(base, typed, personalForm(newer));
  const mine = { recentDistance: "5", recentDuration: "24:00", recentDate: "2026-12-01" };
  const theirs = { recentDistance: "10", recentDuration: "50:00", recentDate: "2026-12-20" };
  const { recentDistance, recentDuration, recentDate, weight } = personalFields(merged);
  assert.deepEqual({ recentDistance, recentDuration, recentDate }, mine);
  assert.equal(weight, "70");
  assert.deepEqual(personalConflict(merged, newer), { mine, theirs });
  assert.equal(personalConflict(typed, read), null);
  // Untouched, the run just follows the server.
  const followed = mergeForm(base, base, personalForm(newer));
  assert.equal(personalFields(followed).recentDistance, "10");
  assert.equal(personalConflict(followed, newer), null);
});

test("Dati personali needs a new choice when either run changed after the question", () => {
  const read = {
    birth_year: 1990, height_cm: 178, weight_kg: 72, sex: null, experience: null, runs_per_week: 4,
    injuries: [], weekly_minutes: 120, recent_distance_km: 5, recent_seconds: 1500, recent_date: "2026-12-01",
    updated_at: "v1",
  };
  const ten = { ...read, recent_distance_km: 10, recent_seconds: 3000, updated_at: "v2" };
  const eight = { ...ten, recent_distance_km: 8, recent_seconds: 2400, updated_at: "v3" };
  const typed = editPersonalRun(personalForm(read), "recentDuration", "24:00", read);
  const shown = personalConflict(typed, ten)!;
  const changed = editPersonalRun(typed, "recentDuration", "23:00", read);
  const updated = personalConflict(typed, eight)!;
  for (const keep of ["mine", "theirs"] as const) {
    assert.deepEqual(keepPersonalRun(typed, keep, shown, eight), { conflict: updated });
    assert.deepEqual(keepPersonalRun(changed, keep, shown, ten), { conflict: personalConflict(changed, ten) });
    const retried = keepPersonalRun(typed, keep, updated, eight);
    assert.ok(retried.form);
    const { data } = personalDataPayload(personalFields(retried.form), eight, today, 2026);
    assert.equal(data?.expected_updated_at, "v3");
    assert.equal(data?.recent_distance_km, keep === "mine" ? 5 : 8);
  }
});
