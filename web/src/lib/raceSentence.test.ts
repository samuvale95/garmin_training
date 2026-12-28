import assert from "node:assert/strict";
import { test } from "node:test";
import { goalGapSentence } from "./raceSentence";

const half = { targetTime: "1:55:00", distanceKm: 21.0975, weeksLeft: 11, verdict: "è ambizioso" };

test("behind the target: what is missing, per km or per mile", () => {
  assert.equal(goalGapSentence({ ...half, gapSeconds: 253 }, "km"), "Obiettivo 1:55:00. Mancano 12″/km in 11 settimane: è ambizioso.");
  assert.equal(goalGapSentence({ ...half, gapSeconds: 253 }, "mi"), "Obiettivo 1:55:00. Mancano 19″/mi in 11 settimane: è ambizioso.");
  assert.equal(goalGapSentence({ ...half, gapSeconds: 22, weeksLeft: 1, verdict: null }, "km"), "Obiettivo 1:55:00. Mancano 1″/km in 1 settimana.");
  assert.equal(goalGapSentence({ ...half, gapSeconds: 253, weeksLeft: 0, verdict: null }, "km"), "Obiettivo 1:55:00. Mancano 12″/km.");
});

test("no difference, or one that rounds to nothing, is in line with the target", () => {
  for (const gapSeconds of [0, 8, -8]) {
    for (const units of ["km", "mi"] as const) {
      assert.equal(goalGapSentence({ ...half, gapSeconds }, units), "Obiettivo 1:55:00. Oggi sei in linea con l’obiettivo.", `${gapSeconds} ${units}`);
    }
  }
});

test("ahead of the target says faster than what, never a zero", () => {
  assert.equal(goalGapSentence({ ...half, gapSeconds: -106 }, "km"), "Obiettivo 1:55:00. Oggi sei 5″/km più veloce del passo che serve.");
  assert.equal(goalGapSentence({ ...half, gapSeconds: -106 }, "mi"), "Obiettivo 1:55:00. Oggi sei 8″/mi più veloce del passo che serve.");
  // The smallest difference that counts never reads as zero in either unit.
  assert.equal(goalGapSentence({ ...half, gapSeconds: -11 }, "km"), "Obiettivo 1:55:00. Oggi sei 1″/km più veloce del passo che serve.");
  assert.equal(goalGapSentence({ ...half, gapSeconds: -11 }, "mi"), "Obiettivo 1:55:00. Oggi sei 1″/mi più veloce del passo che serve.");
});
