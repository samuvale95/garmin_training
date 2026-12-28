import assert from "node:assert/strict";
import { test } from "node:test";

import { onboardingTimes, settingsAvailabilityPayload, settingsTimes, splitTimeFields, wizardTimes } from "./availability";

test("the wizard declares weekday and weekend time apart, and the day of the long run", () => {
  assert.deepEqual(wizardTimes(60, 120, 6), {
    max_daily_minutes: null, weekday_minutes: 60, weekend_minutes: 120, long_run_day: 6,
  });
  // The top weekend choice reads "2 h+": no limit.
  assert.equal(wizardTimes(40, 150, 5).weekend_minutes, null);
});

test("onboarding declares the weekday time and leaves the weekend it did not ask", () => {
  assert.deepEqual(onboardingTimes("45", 5), { max_daily_minutes: null, weekday_minutes: 45, long_run_day: 5 });
  assert.equal(onboardingTimes("75", 6).weekday_minutes, null);
});

test("settings save and read back distinct limits, then clear just one", () => {
  const saved = settingsTimes("1", "600");
  assert.deepEqual(saved, { weekday_minutes: 1, weekend_minutes: 600 });
  assert.ok(saved);
  const fields = splitTimeFields(saved);
  assert.deepEqual(fields, { weekday: "1", weekend: "600" });
  assert.deepEqual(settingsTimes("", fields.weekend), { weekday_minutes: null, weekend_minutes: 600 });
  assert.deepEqual(splitTimeFields({}), { weekday: "", weekend: "" });
});

test("settings reject zero, negative, fractional or excessive minutes in either field", () => {
  for (const invalid of ["0", "-1", "1.5", "601", "Infinity", "abc"]) {
    assert.equal(settingsTimes(invalid, "60"), null);
    assert.equal(settingsTimes("45", invalid), null);
  }
});

test("Disponibilità keeps weekday and weekend caps when the general limit changes", () => {
  const saved = { weekday_minutes: 45, weekend_minutes: 90 };
  const required = { days: [1, 4, 6], sessions: "2", ...splitTimeFields(saved) };
  const unchanged = { expected_revision: 4, available_days: [1, 4, 6], max_sessions_per_day: 2, ...saved };
  assert.deepEqual(settingsAvailabilityPayload(4, { ...required, minutes: "60" }), { ...unchanged, max_daily_minutes: 60 });
  assert.deepEqual(settingsAvailabilityPayload(4, { ...required, minutes: "" }), { ...unchanged, max_daily_minutes: null });
});
