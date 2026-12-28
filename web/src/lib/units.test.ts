import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDistance, formatDistanceInput, formatDistanceValue, formatPaceMinSec, formatPaceRange, parsePaceMinSec, toDisplayDistance, toKilometers } from "./format";

test("km and miles convert both ways", () => {
  assert.equal(toDisplayDistance(10), 10);
  assert.equal(toKilometers(10), 10);
  assert.ok(Math.abs(toDisplayDistance(1.609344, "mi") - 1) < 1e-6);
  assert.ok(Math.abs(toKilometers(toDisplayDistance(21.0975, "mi"), "mi") - 21.0975) < 1e-9);
});

test("distances are written in the chosen unit, short ones in metres", () => {
  assert.equal(formatDistance(10, "km"), "10 km");
  assert.equal(formatDistance(10, "mi"), "6,2 mi");
  assert.equal(formatDistanceValue(0.4, "mi"), "400 m");
  assert.equal(formatDistanceValue(12.5, "km"), "12,5 km");
  assert.equal(formatDistance(6.761, "km", 3), "6,76 km");
  assert.equal(formatDistance(toKilometers(6.761, "mi"), "mi", 3), "6,76 mi");
  assert.equal(formatDistanceInput(6.761, "km"), "6.76");
});

test("paces follow the unit", () => {
  assert.equal(formatPaceMinSec(300), "5:00");
  assert.equal(formatPaceMinSec(300, "mi"), "8:03");
  assert.equal(formatPaceRange({ slower_sec_per_km: 330, faster_sec_per_km: 300 }, "km"), "5:30-5:00");
  assert.equal(parsePaceMinSec("4:40"), 280);
  assert.equal(parsePaceMinSec("5"), 300);
  assert.equal(parsePaceMinSec("8:00", "mi"), 480 / 1.609344);
  assert.equal(parsePaceMinSec("4:75"), null);
  assert.equal(parsePaceMinSec("ciao"), null);
});

test("every displayed second from 3:00 through 20:00 round-trips in both units", () => {
  for (const units of ["km", "mi"] as const) {
    for (let seconds = 180; seconds <= 1200; seconds++) {
      const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      const pace = parsePaceMinSec(text, units);
      assert.notEqual(pace, null, `${text} min/${units}`);
      // The settings API persists numeric seconds/km in JSON.
      assert.equal(formatPaceMinSec(JSON.parse(JSON.stringify(pace)), units), text, `${text} min/${units}`);
    }
  }
});
