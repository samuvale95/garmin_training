/** «Today» is the device's local date, in any time zone and across the clock changes. */
import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { formatMinutes } from "./format";
import { currentDayKey, msUntilNextDay, subscribeDay } from "./today";

const HOUR = 3_600_000;
const original = process.env.TZ;
afterEach(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

test("Europe/Rome: just after midnight it is already the new day", () => {
  process.env.TZ = "Europe/Rome";
  const now = new Date("2026-06-14T22:30:00Z"); // 00:30 on the 15th in Rome
  assert.equal(currentDayKey(now), "2026-06-15");
  assert.equal(msUntilNextDay(now), 23.5 * HOUR);
});

test("UTC-8: in the evening it is still today, not UTC's tomorrow", () => {
  process.env.TZ = "America/Los_Angeles";
  const now = new Date("2026-01-16T06:30:00Z"); // 22:30 on the 15th, UTC-8
  assert.equal(currentDayKey(now), "2026-01-15");
  assert.equal(msUntilNextDay(now), 1.5 * HOUR);
});

test("the day the clocks move lasts 23 or 25 hours", () => {
  process.env.TZ = "Europe/Rome";
  assert.equal(msUntilNextDay(new Date(2026, 2, 29, 0, 0)), 23 * HOUR);
  assert.equal(msUntilNextDay(new Date(2026, 9, 25, 0, 0)), 25 * HOUR);
});

test("subscribers hear the day change at midnight and on coming back to the tab", () => {
  process.env.TZ = "Europe/Rome";
  const listeners = new Map<string, () => void>();
  const target = { addEventListener: (type: string, listener: () => void) => void listeners.set(type, listener), removeEventListener: (type: string) => void listeners.delete(type) };
  const globals = globalThis as unknown as { window?: unknown; document?: unknown };
  const before = { window: globals.window, document: globals.document };
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date("2026-06-14T21:59:00Z") });
  globals.window = { ...target, setTimeout, clearTimeout };
  globals.document = { ...target, visibilityState: "visible" };
  try {
    const seen: string[] = [];
    const stop = subscribeDay(() => seen.push(currentDayKey()));
    mock.timers.tick(61_000 + 500);
    assert.deepEqual(seen, ["2026-06-15"]);
    // Timers do not run while the device sleeps: the return to the tab catches up.
    mock.timers.setTime(new Date("2026-06-17T08:00:00Z").getTime());
    listeners.get("visibilitychange")!();
    assert.equal(seen.at(-1), "2026-06-17");
    stop();
    assert.equal(listeners.size, 0);
  } finally {
    mock.timers.reset();
    globals.window = before.window;
    globals.document = before.document;
  }
});

test("minutes are rounded before being split into hours", () => {
  assert.equal(formatMinutes(119.6), "2h00");
});
