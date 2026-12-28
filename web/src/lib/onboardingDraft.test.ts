import assert from "node:assert/strict";
import { test } from "node:test";
import { createOnboardingDraft, savedOnboardingGoal, type DraftAttempt } from "./onboardingDraft";

test("a lost response and reload replay the request id and body, changed answers use a new id", async () => {
  let persisted: DraftAttempt | null = null;
  let ids = 0;
  const newId = () => String(++ids);
  const remember = (attempt: DraftAttempt) => { persisted = JSON.parse(JSON.stringify(attempt)); };
  const draft = { name: "Il mio piano", inputs: { user_prompt: "Il lungo la domenica." } };
  const writes = new Map<string, string>();
  await assert.rejects(createOnboardingDraft(draft, persisted, remember, async (body) => {
    assert.ok(persisted);
    writes.set(body.request_id, JSON.stringify(body));
    throw new TypeError("Risposta persa");
  }, newId));

  await createOnboardingDraft(draft, persisted, remember, async (body) => {
    assert.equal(writes.get(body.request_id), JSON.stringify(body));
  }, newId);
  assert.equal(ids, 1);

  await createOnboardingDraft({ ...draft, inputs: { user_prompt: "Il lungo il sabato." } }, persisted, remember, async (body) => {
    assert.equal(body.request_id, "2");
  }, newId);
});

test("a goal saved by a lost response is taken again, a different or used one is not", () => {
  const body = { type: "race", name: "Mezza maratona", race_date: "2027-04-05", distance_km: 21.0975, target_time_seconds: null };
  const saved = { ...body, status: "active", linked_program_ids: [] as string[] };
  assert.equal(savedOnboardingGoal([saved], body), saved);
  assert.equal(savedOnboardingGoal([saved], { ...body, race_date: "2027-05-09" }), undefined);
  assert.equal(savedOnboardingGoal([{ ...saved, status: "archived" }], body), undefined);
  assert.equal(savedOnboardingGoal([{ ...saved, linked_program_ids: ["p1"] }], body), undefined);
  const fitness = { type: "fitness", name: "Stare in forma", race_date: null, distance_km: null, target_time_seconds: null };
  const stored = { type: "fitness", name: "Stare in forma", status: "active", linked_program_ids: [] };
  assert.equal(savedOnboardingGoal([stored], fitness), stored);
});
