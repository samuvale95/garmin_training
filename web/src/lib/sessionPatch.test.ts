import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionPatch } from "./sessionPatch";
import type { TrainingSession } from "./types";

const swim: TrainingSession = {
  date: "2026-12-27", sport: "swimming", title: "Nuoto", steps: [{ type: "interval", duration_type: "distance", duration_value: 1 }],
  priority: "flexible", pool_length_m: 25, is_short_active: true, short_variant: { title: "Breve", steps: [] },
};
const CORE = ["date", "description", "sport", "steps", "title"];

test("unchanged extras stay out, so the server can drop them on a sport change", () => {
  assert.deepEqual(Object.keys(sessionPatch(swim, { ...swim, date: "2026-12-28" })).sort(), CORE);
  assert.deepEqual(Object.keys(sessionPatch(swim, { ...swim, sport: "running" })).sort(), CORE);
});

test("priority and pool length are sent when edited", () => {
  const body = sessionPatch(swim, { ...swim, priority: "key", pool_length_m: 50 });
  assert.equal(body.priority, "key");
  assert.equal(body.pool_length_m, 50);
  assert.equal(sessionPatch(swim, { ...swim, pool_length_m: null }).pool_length_m, null);
  assert.equal("priority" in sessionPatch(swim, { ...swim, priority: "normal" }), false);
});

test("lightening sends is_short_active false, even if this copy already said so", () => {
  const lighter = { ...swim, steps: [], is_short_active: false };
  assert.equal(sessionPatch(swim, lighter).is_short_active, false);
  assert.equal(sessionPatch({ ...swim, is_short_active: false }, lighter).is_short_active, false);
});
