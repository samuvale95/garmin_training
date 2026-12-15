import assert from "node:assert/strict";
import { test } from "node:test";
import type { Step, TrainingSession } from "@/lib/types";
import { finalPace, heroLines, sessionDetailMetrics, sessionPhases, sessionSegments } from "./sessionInfo";

const effort: Step = {
  type: "interval", duration_type: "distance", duration_value: 0.8, note: "In controllo",
  target_pace: { slower_sec_per_km: 285, faster_sec_per_km: 275 },
};
const recovery: Step = {
  type: "recovery", duration_type: "time", duration_value: 1.5,
  target_pace: { slower_sec_per_km: 390, faster_sec_per_km: 360 },
};
const cooldown: Step = {
  ...recovery, type: "cooldown", duration_value: 10, note: "Rientro tranquillo",
};
const repeats: TrainingSession = {
  date: "2026-12-18", sport: "running", title: "Ripetute",
  steps: [{ reps: 6, steps: [effort, recovery] }, cooldown],
};

test("the day heading uses the effective title without appending a metric", () => {
  for (const title of ["Lento 45′", "Medio 50′", "Corsa 40'", "Lungo 16 km", "Progressivo 50′", "Ripetute"]) {
    assert.equal(heroLines({ ...repeats, title }).filter(Boolean).join(" "), title);
  }
  assert.deepEqual(heroLines({
    ...repeats, is_short_active: true, short_variant: { title: "Breve 25′", steps: [effort] },
  }), ["Breve 25′", ""]);
});

test("repeats are compact in the phase list and expanded in the profile", () => {
  const phases = sessionPhases(repeats);
  assert.equal(phases.length, 2);
  assert.equal(phases[0].label, "6 × 800 m");
  assert.equal(phases[0].pace, "4:45–4:35/km");
  assert.match(phases[0].detail, /In controllo · Recupero · 1 min 30 s · 6:30–6:00\/km/);
  const segments = sessionSegments(repeats);
  assert.equal(segments.length, 13);
  assert.equal(finalPace(segments), "4:45–4:35/km");
  assert.equal(sessionDetailMetrics(repeats).mainPace, "4:45–4:35/km");
  assert.equal(sessionDetailMetrics(repeats).estimatedDistance, true);
});

test("older flat repeats remain compact if their instructions match", () => {
  const flat = { ...repeats, steps: [effort, recovery, effort, recovery] };
  assert.equal(sessionPhases(flat)[0].label, "2 × 800 m");
  const changedNote = { ...flat, steps: [effort, recovery, { ...effort, note: "In salita" }, recovery] };
  assert.equal(sessionPhases(changedNote)[2].label, "In salita");
});

test("time-only activities display duration and sport-specific instructions without pace or distance", () => {
  for (const sport of ["cycling", "strength_training", "running"] as const) {
    const timeOnly = {
      ...repeats, sport, steps: [{
        type: "interval", duration_type: "time", duration_value: 45,
        target_power: sport === "cycling" ? { low: 180, high: 200 } : null,
      } satisfies Step],
    };
    const metrics = sessionDetailMetrics(timeOnly);
    assert.equal(metrics.minutes, 45);
    assert.equal(metrics.km, null);
    assert.equal(metrics.mainPace, null);
    assert.equal(finalPace(sessionSegments(timeOnly)), null);
    assert.equal(sessionPhases(timeOnly)[0].pace, null);
    if (sport === "cycling") assert.match(sessionPhases(timeOnly)[0].detail, /180–200 W/);
  }
  const swim = { ...repeats, sport: "swimming", steps: [{ ...effort, target_pace: null, stroke: "free" }] };
  assert.equal(sessionDetailMetrics(swim).km, 0.8);
  assert.match(sessionPhases(swim)[0].detail, /800 m · stile libero/);
  const rawGarmin = { date: repeats.date, sport: "cycling", title: "Uscita" };
  assert.equal(sessionDetailMetrics(rawGarmin).minutes, 0);
});
