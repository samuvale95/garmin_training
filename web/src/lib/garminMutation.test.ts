import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "./apiFailure";
import { confirmGarminMutation, requireGarminDeletions, requireGarminMove, type GarminConfirmed } from "./garminMutation";
import type { ExternalWorkout, ScheduledWorkout } from "./types";

const external = [
  { workout_id: 7, title: "Lungo", date: "2026-12-29" },
  { workout_id: 3, title: "Bici", date: "2026-12-31" },
];
const conflict = (workouts = external) => new ApiError(409, { category: "external_workout", message: "Conferma", details: [], workouts });
const passo = (workouts: ExternalWorkout[]) => new ApiError(409, { category: "passo_session", message: "Conferma", details: [], workouts });
const nothing = { external: [], sessions: [] };

test("asks with Garmin titles and dates; a confirmation sends exactly the server ids", async () => {
  const calls: GarminConfirmed[] = [];
  let approve!: (confirmed: boolean) => void;
  const result = confirmGarminMutation(async (confirmed) => {
    calls.push(confirmed);
    if (!confirmed.external.length) throw conflict();
    return "fatto";
  }, (items) => {
    assert.deepEqual(items, external);
    return new Promise((resolve) => { approve = resolve; });
  });
  await Promise.resolve();
  assert.deepEqual(calls, [nothing]);
  approve(true);
  assert.equal(await result, "fatto");
  assert.deepEqual(calls, [nothing, { external: [7, 3], sessions: [] }]);
});

test("cancel sends no write retry and malformed or changed confirmation is not replayed", async () => {
  let calls = 0;
  assert.equal(await confirmGarminMutation(async () => {
    calls++;
    throw conflict();
  }, async () => false), null);
  assert.equal(calls, 1);

  const changed = conflict(external.slice(1));
  await assert.rejects(confirmGarminMutation(async ({ external: ids }) => { throw ids.length ? changed : conflict(); }, async () => true), (error) => error === changed);
});

test("two entries of one external workout are asked about, and confirmed with one id", async () => {
  let asked = 0;
  const result = await confirmGarminMutation(async (confirmed) => {
    if (!confirmed.external.length) throw conflict([external[0], { ...external[0], date: "2026-12-30" }]);
    return confirmed;
  }, async () => {
    asked++;
    return true;
  });
  assert.equal(asked, 1);
  assert.deepEqual(result, { external: [7], sessions: [] });
});

test("a session that would change is named only after the user has seen it", async () => {
  const mine = { ...external[1], external: false, passo_session_id: "s2" };
  const shown: ExternalWorkout[][] = [];
  const calls: GarminConfirmed[] = [];
  const send = async (confirmed: GarminConfirmed) => {
    calls.push(confirmed);
    if (!confirmed.external.length) throw conflict([external[0]]);
    if (!confirmed.sessions.includes("s2")) throw passo([mine]);
    return "fatto";
  };
  assert.equal(await confirmGarminMutation(send, async (items) => { shown.push(items); return true; }), "fatto");
  assert.deepEqual(shown, [[external[0]], [mine]]);
  assert.deepEqual(calls.at(-1), { external: [7], sessions: ["s2"] });

  calls.length = 0;
  assert.equal(await confirmGarminMutation(send, async (items) => items[0].passo_session_id === undefined), null);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => !call.sessions.length));
});

test("a session the screen already told about goes with the first request; the same refusal is not asked twice", async () => {
  const refusal = passo([{ ...external[0], external: false, passo_session_id: "s1" }]);
  await assert.rejects(confirmGarminMutation(async (confirmed) => {
    assert.deepEqual(confirmed, { external: [], sessions: ["s1"] });
    throw refusal;
  }, async () => assert.fail("nothing new to ask"), ["s1"]), (error) => error === refusal);
});

test("HTTP success still requires a successful move and an outcome for each deletion", () => {
  const workouts = external.map((item, index): ScheduledWorkout => ({ ...item, scheduled_workout_id: 120 + index, sport: "running" }));
  const moved = { workout: workouts[0], success: true };
  assert.equal(requireGarminMove(moved), moved);
  assert.throws(() => requireGarminMove({ ...moved, success: false, error: "Data rifiutata" }), /Data rifiutata/);
  const failed = { workout: workouts[1], success: false, error: "Operazione rifiutata" };
  assert.throws(() => requireGarminDeletions(workouts, [moved, failed]), /Bici.*Operazione rifiutata/);
  assert.throws(() => requireGarminDeletions(workouts, [moved]), /Bici.*Eliminazione non riuscita/);
  assert.equal(requireGarminDeletions([workouts[0]], [moved]).length, 1);
});
