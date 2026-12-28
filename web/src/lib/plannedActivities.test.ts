import assert from "node:assert/strict";
import { test } from "node:test";
import table from "../../../tests/fixtures/activity_matching.json" with { type: "json" };
import { ALSO_DONE_BY, firstSessionDone, freeRecordings, liveMatchSlot, matchPlannedActivities, planFamily, unclaimedRecording, withoutRecording, type PlannedSlot } from "./plannedActivities";
import type { StoredActivity, StravaActivityMatch } from "./types";

const activity = (id: number, more: Partial<StoredActivity> = {}): StoredActivity => ({
  activity_id: id, day: "2026-12-26", title: "Corsa", sport: "running", family: "run", label: "Corsa",
  start_time: null, minutes: 40, distance_km: 8, kcal: 500, source: "garmin", ...more,
});
const two = [{ id: "a", sport: "running" }, { id: "b", sport: "running" }];
const ids = (done: (StoredActivity | null)[]) => done.map((a) => a?.activity_id ?? null);
const strava = (id: number, family = "run"): StravaActivityMatch => ({ matched: true, activity_id: id, family });
/** The slot the live Strava match ticks off, after the recorded activities. */
const live = (activities: StoredActivity[], planned: PlannedSlot[], match?: StravaActivityMatch) =>
  liveMatchSlot(activities, planned, matchPlannedActivities(activities, planned).done, match);

interface Case {
  name: string;
  sessions: { id: string; day: number; off?: boolean; sport?: string }[];
  activities: { id: number; day: number; sport?: string; source?: StoredActivity["source"]; named?: string; workout?: number }[];
  done: Record<string, number>;
  claimed: Record<string, string>;
  screensDone?: Record<string, number>;
}

for (const c of table.cases as unknown as Case[]) {
  test(`the screens follow the server: ${c.name}`, () => {
    const done: Record<string, number> = {};
    const active = c.sessions.filter((s) => !s.off);
    for (const day of new Set(active.map((s) => s.day))) {
      const slots = active.filter((s) => s.day === day).map((s) => ({ id: s.id, sport: s.sport ?? "running" }));
      // What GET /activities answers: each activity with the session it belongs to.
      const recorded = c.activities.filter((a) => a.day === day).map((a) => activity(a.id, {
        sport: a.sport ?? "running", family: planFamily(a.sport ?? "running"), source: a.source ?? "garmin",
        plan_session_id: c.claimed[String(a.id)] ?? null,
      }));
      matchPlannedActivities(recorded, slots).done.forEach((a, i) => { if (a) done[slots[i].id] = a.activity_id; });
    }
    const expected = c.screensDone
      ?? Object.fromEntries(Object.entries(c.done).filter(([id]) => active.some((s) => s.id === id)));
    assert.deepEqual(done, expected);
  });
}

// The screens' own rule, used when the server has not said (an answer cached before it did).
for (const c of table.cases as unknown as Case[]) {
  if (c.sessions.some((s) => s.off || "workout" in s) || c.activities.some((a) => a.named || a.workout)) continue;
  test(`the screens' own rule agrees with the server: ${c.name}`, () => {
    const done: Record<string, number> = {};
    for (const day of new Set(c.sessions.map((s) => s.day))) {
      const slots = c.sessions.filter((s) => s.day === day).map((s) => ({ id: s.id, sport: s.sport ?? "running" }));
      const recorded = c.activities.filter((a) => a.day === day).map((a) => activity(a.id, {
        sport: a.sport ?? "running", family: planFamily(a.sport ?? "running"), source: a.source ?? "garmin",
      }));
      matchPlannedActivities(recorded, slots).done.forEach((a, i) => { if (a) done[slots[i].id] = a.activity_id; });
    }
    assert.deepEqual(done, c.done);
  });
}

const gym = (id: number, more: Partial<StoredActivity> = {}) => activity(id, { sport: "strength_training", family: "strength", ...more });
const calisthenics = { id: "c", sport: "calisthenics" };
const weights = { id: "f", sport: "strength_training" };

test("the other family that does a planned sport is the server's", () => {
  assert.deepEqual(ALSO_DONE_BY, table.also);
});

test("a live gym match does calisthenics only when no strength session is open", () => {
  assert.equal(live([], [calisthenics], strava(9, "strength")), 0);
  assert.equal(live([], [calisthenics, weights], strava(9, "strength")), 1);
  assert.equal(live([gym(1, { plan_session_id: "f" })], [calisthenics, weights], strava(9, "strength")), -1);
});

test("a gym recording read live goes to the day's open strength session first", () => {
  const live9 = [{ activity_id: 9, sport: "strength_training" }];
  assert.equal(freeRecordings([], live9, calisthenics, [calisthenics]).length, 1);
  assert.equal(freeRecordings([], live9, calisthenics, [calisthenics, weights]).length, 0);
  assert.equal(freeRecordings([], live9, weights, [calisthenics, weights]).length, 1);
  // Both recordings imported, the server gave one to the strength session: the other is free.
  const imported = [gym(1, { plan_session_id: "f" }), gym(9, { plan_session_id: null })];
  assert.equal(freeRecordings(imported, live9, calisthenics, [calisthenics, weights]).length, 1);
  assert.equal(firstSessionDone([], [calisthenics], live9, undefined), true);
  assert.equal(firstSessionDone([], [calisthenics, weights], live9, undefined), false);
});

test("a gym recording leaves no calisthenics session waiting, strength first", () => {
  const date = "2026-12-20";
  const sessions = [{ date, sport: "calisthenics", id: "c" }, { date, sport: "strength_training", id: "f" }];
  assert.deepEqual(withoutRecording(sessions, [{ date, sport: "WeightTraining" }]).map((s) => s.id), ["c"]);
  assert.deepEqual(withoutRecording(sessions.slice(0, 1), [{ date, sport: "WeightTraining" }]), []);
});

test("a calendar entry with no session takes only an activity no session claimed", () => {
  const entries = [{ sport: "running" }, { sport: "running", passo_session_id: "b" }];
  const activities = [activity(1, { plan_session_id: "b" }), activity(2, { plan_session_id: null })];
  assert.deepEqual(ids(matchPlannedActivities(activities, entries).done), [2, 1]);
  assert.deepEqual(ids(matchPlannedActivities(activities.slice(0, 1), entries).done), [null, 1]);
});

test("an answer cached without the field still matches by sport, one each", () => {
  assert.deepEqual(ids(matchPlannedActivities([activity(1)], two).done), [1, null]);
});

test("a Strava run of its own counts while the day's ride is assigned", () => {
  const ride = activity(1, { sport: "cycling", family: "ride", plan_session_id: "r" });
  const planned = [{ id: "r", sport: "cycling" }, { id: "a", sport: "running" }];
  assert.equal(live([ride], planned, strava(9)), 1);
});

test("a recorded Strava activity is the server's to assign, never matched again", () => {
  const recorded = activity(9, { source: "strava", plan_session_id: "b" });
  assert.equal(live([recorded], two, strava(9)), -1);
  assert.equal(live([activity(9, { source: "strava", plan_session_id: null })], [{ sport: "swimming" }], strava(9, "swim")), -1);
  // Another source may use the same number.
  assert.equal(live([activity(9, { sport: "cycling", family: "ride" })], [{ id: "a", sport: "running" }], strava(9)), 0);
});

test("a match not imported yet may be a copy of a run already counted: it waits", () => {
  assert.equal(live([activity(1, { plan_session_id: "b" })], two, strava(9)), -1);
  assert.equal(live([activity(1, { plan_session_id: null })], [{ sport: "running" }, { sport: "running" }], strava(9)), -1);
  // A run belonging to a session that is not shown (program off, other day) counts as taken too.
  assert.equal(live([activity(1, { plan_session_id: "off" })], two, strava(9)), -1);
});

test("a live match ticks off one session of its sport, whatever the day's first one is", () => {
  const planned = [{ id: "r", sport: "cycling" }, { id: "a", sport: "running" }, { id: "b", sport: "running" }];
  assert.equal(live([], planned, strava(9)), 1);
  assert.equal(live([], two, strava(9, "ride")), -1);
  assert.equal(live([], two, { matched: false }), -1);
  assert.equal(live([], two, undefined), -1);
});

test("a Garmin recording read live is free unless it, or its copy, belongs to a session", () => {
  const stored = [activity(1, { sport: "cycling", family: "ride", plan_session_id: "r" }), activity(2, { plan_session_id: null })];
  assert.equal(unclaimedRecording(stored, { activity_id: 1, sport: "cycling" }), false);
  assert.equal(unclaimedRecording(stored, { activity_id: 2, sport: "running" }), true);
  assert.equal(unclaimedRecording(stored, { activity_id: 3, sport: "running" }), true);  // not imported yet
  assert.equal(unclaimedRecording(stored, { activity_id: 3, sport: "road_biking" }), false);
});

test("every name of a sport has the server's family", () => {
  for (const [sport, family] of Object.entries(table.families)) assert.equal(planFamily(sport), family, sport);
});

const recording = (activity_id: number, sport: string) => ({ activity_id, sport, date: "2026-12-26" });

test("a walk or a ride recorded today does not do the day's run", () => {
  const run = [{ id: "a", sport: "running" }];
  const others = [recording(1, "walking"), recording(2, "road_biking"), recording(3, "fitness_equipment")];
  assert.deepEqual(freeRecordings([], others, run[0]), []);
  assert.equal(firstSessionDone([], run, others, undefined), false);
  assert.deepEqual(freeRecordings([], [...others, recording(4, "trail_running")], run[0]).map((r) => r.activity_id), [4]);
  assert.equal(firstSessionDone([], run, [recording(4, "trail_running")], undefined), true);
});

test("the day is done by the server's activity, the live match or a free recording of its sport", () => {
  const planned = [{ id: "a", sport: "strength_training" }];
  assert.equal(firstSessionDone([], planned, [], undefined), false);
  assert.equal(firstSessionDone([], planned, [recording(1, "fitness_equipment")], undefined), true);
  assert.equal(firstSessionDone([], planned, [], strava(9, "strength")), true);
  assert.equal(firstSessionDone([], planned, [], strava(9, "run")), false);
  const done = activity(1, { sport: "strength_training", family: "strength", plan_session_id: "a" });
  assert.equal(firstSessionDone([done], planned, [], undefined), true);
  // Another session's activity, stored or not, does nothing here.
  assert.equal(firstSessionDone([{ ...done, plan_session_id: "b" }], planned, [recording(1, "strength_training")], undefined), false);
  assert.equal(firstSessionDone([], [], [recording(1, "running")], undefined), false);
});

test("a session still waits for its recording when the day only has another sport", () => {
  const session = (sport: string, date = "2026-12-26") => ({ sport, date });
  const sessions = [session("running"), session("strength_training"), session("running", "2026-12-27")];
  assert.deepEqual(withoutRecording(sessions, [recording(1, "walking")]), sessions);
  assert.deepEqual(withoutRecording(sessions, [recording(1, "running"), recording(2, "fitness_equipment")]), [sessions[2]]);
  // One recording, one session.
  assert.equal(withoutRecording([session("running"), session("running")], [recording(1, "running")]).length, 1);
});
