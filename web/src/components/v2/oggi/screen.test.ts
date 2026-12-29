import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrainingSession } from "@/lib/types";
import { minutesText, sessionFigures, sessionPhases } from "./model";
import { greeting, minutesParts, paceTags, sessionReading, sessionTotals, splitRows, todayMode } from "./screen";
import type { RowVM } from "./viewModel";
import { buildWeek } from "./week";

const pace = { slower_sec_per_km: 285, faster_sec_per_km: 275 };

function read(session: Omit<TrainingSession, "date">, units: "km" | "mi" = "km") {
  const full = { ...session, date: "2026-05-13" };
  const f = sessionFigures(full, units);
  return { minutes: f.minutes, km: f.km, pace: f.pace, repeats: f.repeats, sport: full.sport, units, phases: sessionPhases(full, units) };
}

const soglia = read({
  sport: "running",
  title: "Soglia",
  steps: [
    { type: "warmup", duration_type: "time", duration_value: 15 },
    { reps: 3, steps: [{ type: "interval", duration_type: "distance", duration_value: 2, target_pace: pace }, { type: "recovery", duration_type: "time", duration_value: 2 }] },
  ],
});

const labels = (items: { label: string }[]) => items.map((i) => i.label);

test("the state of the screen", () => {
  const base = { ready: true, hasPlan: true, garmin: true, hasSession: true, recorded: false };
  assert.equal(todayMode({ ...base, ready: false }), "loading");
  assert.equal(todayMode({ ...base, hasPlan: false, garmin: false, hasSession: false }), "empty");
  assert.equal(todayMode(base), "pre");
  assert.equal(todayMode({ ...base, recorded: true }), "post");
  assert.equal(todayMode({ ...base, hasSession: false }), "rest");
  // A recording without a session today is not a session done.
  assert.equal(todayMode({ ...base, hasSession: false, recorded: true }), "rest");
});

test("the greeting, at rest too, and after a session by its sport", () => {
  assert.deepEqual(greeting({ mode: "rest", firstName: "Ada", post: null }), ["Buongiorno,", " Ada"]);
  assert.deepEqual(greeting({ mode: "pre", firstName: null, post: null }), ["Buongiorno", ""]);
  const post = { sport: "running" } as NonNullable<Parameters<typeof greeting>[0]["post"]>;
  assert.deepEqual(greeting({ mode: "post", firstName: "Ada", post }), ["Bella", " corsa."]);
  assert.deepEqual(greeting({ mode: "post", firstName: "Ada", post: { ...post, sport: "strength_training" } }), ["Bella", " seduta."]);
});

test("the totals of a running session, and the phase under the finger", () => {
  assert.deepEqual(labels(sessionTotals(soglia)), ["durata", "distanza", "al km nelle ripetute"]);
  const rep = sessionReading(soglia, 1);
  assert.equal(rep.items[0].value, "Ripetuta 1 di 3");
  assert.deepEqual(rep.items[1], { value: "2", unit: "km", label: "distanza" });
  assert.deepEqual(rep.items[2], { value: "4:40", label: "al km" });
  assert.equal(rep.valueText, "Ripetuta 1 di 3, 2 km, 4:40 al km");
  assert.deepEqual(sessionReading(soglia, 2).items[2], { value: "jog", label: "ritmo libero" });
  assert.match(sessionReading(soglia, null).valueText, /^Intera seduta: \d+ min/);
});

test("strength has no pace and no distance: it counts its phases", () => {
  const strength = read({
    sport: "strength_training",
    title: "Forza",
    steps: [{ reps: 3, steps: [{ type: "interval", duration_type: "reps", duration_value: 12 }, { type: "rest", duration_type: "time", duration_value: 1.5 }] }],
  });
  assert.deepEqual(labels(sessionTotals(strength)), ["durata", "fasi"]);
  const set = sessionReading(strength, 0);
  assert.deepEqual(set.items.map((i) => i.value), ["Serie 1 di 3", "12"]);
  assert.equal(set.items[1].unit, "volte");
  assert.equal(set.valueText, "Serie 1 di 3, 12 volte");
  assert.deepEqual(paceTags(strength.phases), []);
});

test("swimming stays in metres, and a run without targets says the pace is free", () => {
  const swim = read({ sport: "swimming", title: "Nuoto", steps: [{ type: "interval", duration_type: "distance", duration_value: 0.4, target_pace: { slower_sec_per_km: 1100, faster_sec_per_km: 1100 } }] });
  assert.deepEqual(sessionTotals(swim)[1], { value: "400", unit: "m", label: "distanza" });
  assert.equal(sessionTotals(swim)[2].label, "al 100 m");
  const free = read({ sport: "running", title: "Libera", steps: [{ type: "warmup", duration_type: "time", duration_value: 10 }, { type: "cooldown", duration_type: "time", duration_value: 10 }] });
  assert.deepEqual(sessionTotals(free).at(-1), { value: "libero", label: "ritmo" });
});

test("a session with nothing to read shows no figures", () => {
  assert.deepEqual(sessionTotals({ minutes: 0, km: 0, pace: null, repeats: false, phases: [] }), []);
});

test("durations in words", () => {
  assert.deepEqual(minutesParts(57), { value: "57", unit: "min" });
  assert.deepEqual(minutesParts(120), { value: "2", unit: "h" });
  assert.deepEqual(minutesParts(95), { value: "1 h 35", unit: "min" });
  assert.equal(minutesText(95), "1 h 35 min");
});

test("pace tags never sit on top of each other", () => {
  const many = read({ sport: "running", title: "1000", steps: [{ reps: 8, steps: [{ type: "interval", duration_type: "distance", duration_value: 1, target_pace: pace }, { type: "recovery", duration_type: "time", duration_value: 2 }] }] });
  const tags = paceTags(many.phases);
  assert.ok(tags.length > 1 && tags.length < 8);
  tags.slice(1).forEach((tag, i) => assert.ok(tag.x - tags[i].x >= 52));
});

test("yesterday and tomorrow move into the week strip, except when tomorrow is next week", () => {
  const row = (key: string): RowVM => ({ key, label: key, track: key });
  const rows = [row("missed"), row("food"), row("tomorrow")];
  const week = (todayKey: string) => buildWeek({ mondayKey: "2026-05-11", todayKey, sessions: [], hasPlan: false, activities: [], canMiss: () => false });
  const wednesday = splitRows(rows, week("2026-05-13"));
  assert.equal(wednesday.missed?.key, "missed");
  assert.deepEqual(wednesday.rows.map((r) => r.key), ["food"]);
  assert.deepEqual(splitRows(rows, week("2026-05-17")).rows.map((r) => r.key), ["food", "tomorrow"]);
  assert.deepEqual(splitRows(rows, null).rows.map((r) => r.key), ["missed", "food", "tomorrow"]);
});
