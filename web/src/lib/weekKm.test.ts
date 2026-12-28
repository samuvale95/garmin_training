import assert from "node:assert/strict";
import { test } from "node:test";
import { runningKm } from "./weekKm";

test("the kilometres of the week are the running ones", () => {
  assert.equal(runningKm("running", 8), 8);
  assert.equal(runningKm("trail_running", 12), 12);
  assert.equal(runningKm("cycling", 40), 0);
  assert.equal(runningKm("swimming", 2), 0);
  assert.equal(runningKm("walking", 5), 0);
  assert.equal(runningKm(undefined, 5), 0);
});
