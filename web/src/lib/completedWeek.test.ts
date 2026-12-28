import assert from "node:assert/strict";
import { test } from "node:test";
import { completedWeek, shareText } from "./completedWeek";
import type { WeekSummary } from "./types";

const week = (planned: number, done: number | undefined, recorded: number) =>
  ({ planned_sessions: planned, planned_sessions_done: done, done_sessions: recorded, done_minutes: 120 }) as WeekSummary;

test("other activities never complete a week", () => {
  assert.equal(completedWeek(week(3, 1, 5)), null);
  assert.equal(completedWeek(week(3, 0, 3)), null);
});

test("every planned session done completes it", () => {
  assert.deepEqual(completedWeek(week(3, 3, 5)), { done: 3, planned: 3, minutes: 120 });
});

test("no plan, or an answer cached from before the figure: nothing to celebrate", () => {
  assert.equal(completedWeek(week(0, 0, 2)), null);
  assert.equal(completedWeek(week(2, undefined, 2)), null);
  assert.equal(completedWeek(undefined), null);
});

test("the shared line never says zero, nor '1 settimane'", () => {
  assert.equal(shareText("1 di 1 sedute.", 0), "Settimana completa: 1 di 1 sedute.");
  assert.equal(shareText("1 di 1 sedute.", 1), "Settimana completa: 1 di 1 sedute.");
  assert.equal(shareText("2 di 2 sedute.", 3), "Settimana completa: 2 di 2 sedute. 3 settimane di fila.");
});
