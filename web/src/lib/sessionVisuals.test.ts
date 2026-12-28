import assert from "node:assert/strict";
import { test } from "node:test";
import { getSessionAnimation, sessionAnimationKind, type SessionAnimationKind } from "./sessionVisuals";
import type { Step } from "./types";

const run = (title: string, extra: Partial<Parameters<typeof sessionAnimationKind>[0]> = {}) => sessionAnimationKind({ sport: "running", title, ...extra });
const step = (km: number): Step => ({ type: "interval", duration_type: "distance", duration_value: km });

test("the sport decides first", () => {
  const cases: [string, SessionAnimationKind][] = [
    ["strength_training", "forza"], ["calisthenics", "forza"], ["cycling", "bici"], ["swimming", "nuoto"], ["walking", "camminata"], ["rest", "riposo"],
  ];
  for (const [sport, kind] of cases) assert.equal(sessionAnimationKind({ sport, title: "Ripetute" }), kind);
  assert.equal(sessionAnimationKind(null), "riposo");
});

test("a run is read from its title", () => {
  const cases: [string, SessionAnimationKind][] = [
    ["Fartlek 40′", "fartlek"], ["Ritmo maratona 3×3 km", "soglia"], ["Gara 10 km", "gara"], ["Soglia 3×2 km", "soglia"],
    ["Progressivo 50′", "soglia"], ["Ripetute 6×800", "ripetute"], ["Salite brevi", "ripetute"], ["Recupero 30′", "recupero"],
    ["Lungo 24 km", "lungo"], ["Corsa facile", "fondo_lento"], ["Camminata", "camminata"], ["Uscita", "fondo_lento"],
  ];
  for (const [title, kind] of cases) assert.equal(run(title), kind, title);
});

test("with a plain title the steps decide, and the short version wins when active", () => {
  assert.equal(run("Uscita", { steps: [step(16)] }), "lungo");
  assert.equal(run("Uscita", { steps: [{ reps: 4, steps: [step(1)] }] }), "ripetute");
  assert.equal(run("Uscita", { repeats: true }), "ripetute");
  assert.equal(run("Ripetute", { is_short_active: true, short_variant: { title: "Corsa facile", steps: [step(5)] } }), "fondo_lento");
});

test("a defaticamento alone is a stretch, but never takes the figure of the session it closes", () => {
  assert.equal(run("Defaticamento"), "recupero");
  assert.equal(run("Defaticamento 15′"), "recupero");
  assert.equal(run("Ripetute 5x1000 + defaticamento"), "ripetute");
  assert.equal(run("Lungo con defaticamento"), "lungo");
  assert.equal(run("Soglia 3x2 km + defaticamento"), "soglia");
  assert.equal(run("Gara 10 km con defaticamento"), "gara");
  assert.equal(run("Corsa facile con defaticamento"), "fondo_lento");
});

test("a session that is not a sport never shows a runner", () => {
  assert.equal(sessionAnimationKind({ sport: "other", title: "Riposo" }), "riposo");
  assert.equal(sessionAnimationKind({ sport: "other", title: "Giorno libero" }), "riposo");
  assert.equal(sessionAnimationKind({ sport: "other", title: "Mobilità e core" }), "recupero");
  assert.equal(sessionAnimationKind({ sport: "other", title: "Camminata lunga" }), "camminata");
});

test("every kind has a figure and an unknown one falls back", () => {
  assert.equal(getSessionAnimation("nuoto").sprite, "swim");
  assert.equal(getSessionAnimation("boh").sprite, "easy");
  assert.equal(getSessionAnimation(undefined).sprite, "easy");
});
