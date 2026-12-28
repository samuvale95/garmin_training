import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmationsOf, ticksNeeded } from "./confirmations";
import type { DraftValidation } from "./types";

const review = (extra: Partial<DraftValidation>): DraftValidation => ({
  token: "t", status: "compatible", conflicts: [], warnings: [], missing_data: [],
  impact: { added: [], removed: [], preserved: [], programs: [] }, ...extra,
});

test("notes alone ask for nothing", () => {
  const checked = review({ notes: ["Carico fra sport non disponibile"], confirmations: [] });
  assert.deepEqual(confirmationsOf(checked), []);
  assert.equal(ticksNeeded(checked), false);
});

test("a real warning asks for the tick, a replacement is confirmed by its own sheet", () => {
  const load = review({ confirmations: [{ code: "rest_days", message: "Manca un giorno di riposo" }] });
  assert.equal(ticksNeeded(load), true);
  const replaced = review({ confirmations: [{ code: "replacement", message: "Sostituisce 2 sedute" }] });
  assert.equal(ticksNeeded(replaced), false);
  assert.equal(confirmationsOf(replaced).length, 1);
});

test("a check stored before the server told them apart is still asked", () => {
  assert.equal(ticksNeeded(review({ missing_data: ["Non verificabile"] })), true);
  assert.deepEqual(confirmationsOf(null), []);
});
