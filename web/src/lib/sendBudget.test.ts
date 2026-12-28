import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBudget, recordSend, sendDelay, SENDS_PER_WINDOW, SEND_WINDOW_MS } from "./sendBudget";

test("a burst is slowed below the server's limit and resumes after the window", () => {
  let budget = emptyBudget();
  for (let i = 0; i < SENDS_PER_WINDOW; i += 1) {
    assert.equal(sendDelay(budget, 1000 + i), 0);
    budget = recordSend(budget, 1000 + i);
  }
  assert.equal(sendDelay(budget, 2000), 1000 + SEND_WINDOW_MS - 2000);
  assert.equal(sendDelay(budget, 1000 + SEND_WINDOW_MS), 0);
  assert.ok(SENDS_PER_WINDOW < 20);
});

test("a 429 pauses everything", () => {
  assert.equal(sendDelay({ sent: [], pausedUntil: 60_000 }, 0), 60_000);
});
