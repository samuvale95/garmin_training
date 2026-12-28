import assert from "node:assert/strict";
import { test } from "node:test";
import { adaptationLines } from "./adaptationLines";
import type { Adaptation } from "./types";

const card = (kind: string, changes: Adaptation["changes"]): Adaptation => ({
  id: "a", status: "pending", day: "2027-01-15", conflicts: [], source: "ai",
  events: [{ kind, day: "2027-01-15", message: "Sono pronte le prossime settimane di «Mezza», dal 25/1 al 7/2." }],
  changes,
});

test("new weeks are listed by date, not as a replacement of rest", () => {
  const lines = adaptationLines(card("rinnovo", [{ date: "2027-01-25", before: [], after: ["Corsa 40'"], reason: "Nuove settimane del programma" }]));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /prossime settimane/);
  assert.equal(lines[1], "Lun 25: Corsa 40'");
});

test("an adaptation keeps what changes and why", () => {
  const [line] = adaptationLines(card("saltata", [{ date: "2027-01-25", before: ["Soglia"], after: [], reason: "Riscritta" }]));
  assert.equal(line, "Lunedì: riposo invece di Soglia. Riscritta");
});
