import assert from "node:assert/strict";
import { test } from "node:test";
import { manualActivityForm, manualActivityPayload, withEditedActivity } from "./manualActivity";
import type { StoredActivity } from "./types";

const stored: StoredActivity = {
  activity_id: 7, day: "2026-12-20", title: "⚽ Calcetto / Calcio", sport: "soccer", family: "soccer", label: "calcetto",
  start_time: null, minutes: 75, distance_km: 5, kcal: 500, source: "manual", rpe: 8, notes: "sabbia",
};

test("a new activity starts from the usual values", () => {
  const form = manualActivityForm(undefined, "2026-12-26", "km");
  assert.deepEqual(manualActivityPayload(form, "km"), {
    day: "2026-12-26", sport: "soccer", title: "⚽ Calcetto / Calcio", duration_min: 60, distance_km: null, rpe: 7, notes: null,
  });
});

test("editing fills the form, and saving it untouched changes nothing", () => {
  for (const units of ["km", "mi"] as const) {
    const form = manualActivityForm(stored, "2026-12-26", units);
    assert.equal(form.distance, units === "km" ? "5" : "3.11");
    assert.deepEqual(manualActivityPayload(form, units, stored), {
      day: "2026-12-20", sport: "soccer", title: stored.title, duration_min: 75, distance_km: 5, rpe: 8, notes: "sabbia",
    });
  }
});

test("what is typed in miles is saved in kilometres, and an emptied field is cleared", () => {
  const form = manualActivityForm(stored, stored.day, "mi");
  assert.equal(manualActivityPayload({ ...form, distance: "10" }, "mi", stored).distance_km, 16.09344);
  const cleared = manualActivityPayload({ ...form, distance: "", notes: "  " }, "mi", stored);
  assert.deepEqual([cleared.distance_km, cleared.notes], [null, null]);
});

test("a title nobody typed follows the sport, a typed one stays", () => {
  const form = manualActivityForm(stored, stored.day, "km");
  assert.equal(form.title, "");
  assert.equal(manualActivityPayload({ ...form, sport: "cycling" }, "km", stored).title, "🚴 Bici");
  const named = { ...stored, title: "Torneo" };
  assert.equal(manualActivityForm(named, stored.day, "km").title, "Torneo");
});

test("an edited activity leaves its old day and appears on the new one", () => {
  const other = { ...stored, activity_id: 8 };
  const imported = { ...stored, source: "garmin" as const };
  const list = [{ ...stored, plan_session_id: "s1" }, other, imported];
  const saved = { ...stored, day: "2026-12-22", plan_session_id: null };
  assert.deepEqual(withEditedActivity(list, "2026-12-20", "2026-12-20", saved), [other, imported]);
  const week = withEditedActivity(list, "2026-12-20", "2026-12-26", saved);
  assert.deepEqual(week.map((a) => [a.activity_id, a.day]), [[8, "2026-12-20"], [7, "2026-12-20"], [7, "2026-12-22"]]);
  assert.equal("plan_session_id" in week[2], false);
});
