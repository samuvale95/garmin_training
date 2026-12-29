import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompletedActivity, StoredActivity, TrainingSession } from "@/lib/types";
import { buildWeek, type WeekInput } from "./week";

const session = (date: string, title: string, id = `s-${date}-${title}`, sport: TrainingSession["sport"] = "running"): TrainingSession => ({
  id,
  date,
  sport,
  title,
  steps: [{ type: "interval", duration_type: "time", duration_value: 40 }],
});

const activity = (day: string, id: number, more: Partial<StoredActivity> = {}): StoredActivity => ({
  activity_id: id,
  day,
  title: "Corsa del mattino",
  sport: "running",
  family: "run",
  label: "Corsa",
  start_time: null,
  minutes: 40,
  distance_km: 7,
  kcal: 400,
  source: "garmin",
  ...more,
});

const PLAN = [session("2026-05-11", "Fondo"), session("2026-05-12", "Salite"), session("2026-05-13", "Soglia"), session("2026-05-15", "Progressivo"), session("2026-05-17", "Lungo")];

const week = (more: Partial<WeekInput> = {}) =>
  buildWeek({ mondayKey: "2026-05-11", todayKey: "2026-05-13", sessions: PLAN, hasPlan: true, activities: [], canMiss: () => true, ...more }).days;

test("seven days from Monday, with today, yesterday and tomorrow named", () => {
  const days = week();
  assert.deepEqual(days.map((d) => d.letter), ["L", "M", "M", "G", "V", "S", "D"]);
  assert.deepEqual(days.map((d) => d.day), [11, 12, 13, 14, 15, 16, 17]);
  assert.equal(days[1].when, "Ieri, martedì 12");
  assert.equal(days[2].when, "Oggi, mercoledì 13");
  assert.equal(days[3].when, "Domani, giovedì 14");
  assert.equal(days[4].when, "Venerdì 15");
  assert.equal(days[2].today, true);
  assert.equal(days[2].what, "Soglia · 40 min");
  assert.equal(days[0].href, "/week?date=2026-05-11");
});

test("a day is done only with a recording; past days without one are missed", () => {
  const days = week({ activities: [activity("2026-05-11", 1, { plan_session_id: "s-2026-05-11-Fondo" })] });
  assert.deepEqual(days.map((d) => d.mark), ["done", "missed", "planned", "rest", "planned", "rest", "planned"]);
  assert.equal(days[3].what, "Riposo");
});

test("without enough data a past day is not called missed", () => {
  assert.equal(week({ canMiss: () => false })[1].mark, "none");
});

test("a walk does not do the run, and an activity belongs to its own session", () => {
  const walk = activity("2026-05-12", 2, { family: "walk", sport: "walking", title: "Camminata" });
  assert.equal(week({ activities: [walk] })[1].mark, "missed");
  const elsewhere = activity("2026-05-12", 3, { plan_session_id: "another" });
  assert.equal(week({ activities: [elsewhere] })[1].mark, "missed");
});

test("a recording read from the watch and a Strava match count before the import", () => {
  const live = { activity_id: 9, date: "2026-05-12", sport: "running" } as CompletedActivity;
  assert.equal(week({ recordings: [live] })[1].mark, "done");
  const strava = { "2026-05-11": { matched: true, activity_id: 8, family: "run", name: "Corsa", distance_km: 8, duration_min: 40 } };
  assert.equal(week({ strava: strava as unknown as WeekInput["strava"] })[0].mark, "done");
});

test("today follows the card above, and a day with two sessions says how many are done", () => {
  const two = [...PLAN, session("2026-05-13", "Forza", "forza", "strength_training")];
  const today = week({ sessions: two, todayDone: [true, false] })[2];
  assert.equal(today.mark, "planned");
  assert.equal(today.what, "Soglia + Forza · 1 di 2 fatte");
  assert.equal(week({ sessions: two, todayDone: [true, true] })[2].mark, "done");
  assert.equal(week({ todayDone: [true], todayHref: "/session/x" })[2].href, "/session/x");
});

test("paused programs leave no sessions and no invented rest; what was recorded stays", () => {
  const days = week({ sessions: [], hasPlan: false, activities: [activity("2026-05-11", 1, { plan_session_id: "s-paused" })] });
  assert.equal(days[0].mark, "done");
  assert.equal(days[0].what, "Corsa del mattino");
  assert.deepEqual(new Set(days.slice(1).map((d) => `${d.mark}:${d.what}`)), new Set(["none:Nessuna seduta"]));
});

test("rest is said only between the first and the last session of the calendar", () => {
  const days = week({ sessions: [session("2026-05-13", "Soglia"), session("2026-05-15", "Progressivo")] });
  assert.equal(days[1].what, "Nessuna seduta");
  assert.equal(days[3].what, "Riposo");
  assert.equal(days[6].what, "Nessuna seduta");
});
