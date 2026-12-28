import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureDraft, ensureGoal, type Attempt, type AttemptApi, type GoalBody } from "./suMisuraAttempt";
import type { TrainingGoal } from "./programDrafts";
import type { ProgramDraft } from "./types";

/** A server with the two behaviours that matter: goals are never deduplicated, a draft
 * with a known `request_id` is returned as it is. */
function server() {
  const goals: TrainingGoal[] = [];
  const drafts = new Map<string, { id: string; request: string }>();
  let next = 0;
  let loseAnswer = false;
  const answer = <T>(value: T): Promise<T> => {
    if (!loseAnswer) return Promise.resolve(value);
    loseAnswer = false;
    return Promise.reject(new TypeError("risposta persa"));
  };
  const api: AttemptApi = {
    listGoals: async () => [...goals],
    createGoal: (body) => {
      const goal = { ...body, id: `g${++next}`, revision: 1, status: "active", review_interval_days: 28, linked_program_ids: [] } as TrainingGoal;
      goals.push(goal);
      return answer(goal);
    },
    updateGoal: async (id, body) => {
      const goal = goals.find((g) => g.id === id)!;
      assert.equal(body.expected_revision, goal.revision);
      Object.assign(goal, body, { revision: goal.revision + 1 });
      return goal;
    },
    createDraft: (body) => {
      const request = String(body.request_id);
      let draft = drafts.get(request);
      if (!draft) drafts.set(request, (draft = { id: `d${++next}`, request }));
      return answer({ id: draft.id } as ProgramDraft);
    },
    deleteDraft: async (id) => {
      for (const [key, draft] of drafts) if (draft.id === id) drafts.delete(key);
    },
  };
  return { api, goals, drafts, lose: () => (loseAnswer = true) };
}

const race: GoalBody = { type: "race", name: "10 km", sports: ["running"], priority: "primary", race_date: "2027-03-01", distance_km: 10, target_time_seconds: null };
let ids = 0;
const newId = () => `r${++ids}`;

test("a retry after a lost answer writes neither the goal nor the draft twice", async () => {
  const s = server();
  const attempt: Attempt = {};
  s.lose();
  await assert.rejects(ensureGoal(s.api, attempt, race));
  const goal = await ensureGoal(s.api, attempt, race);
  s.lose();
  await assert.rejects(ensureDraft(s.api, attempt, { goal_id: goal.id }, newId));
  await ensureDraft(s.api, attempt, { goal_id: goal.id }, newId);
  assert.equal(s.goals.length, 1);
  assert.equal(s.drafts.size, 1);
});

test("changed choices update the goal of the earlier try and replace its draft", async () => {
  const s = server();
  const attempt: Attempt = {};
  const goal = await ensureGoal(s.api, attempt, race);
  await ensureDraft(s.api, attempt, { goal_id: goal.id, prompt: "a" }, newId);
  const again = await ensureGoal(s.api, attempt, { ...race, target_time_seconds: 2700 });
  await ensureDraft(s.api, attempt, { goal_id: again.id, prompt: "b" }, newId);
  assert.equal(s.goals.length, 1);
  assert.equal(s.goals[0].target_time_seconds, 2700);
  assert.equal(s.drafts.size, 1);
});

test("a draft whose answer got lost is removed when the choices change", async () => {
  const s = server();
  const attempt: Attempt = {};
  s.lose();
  await assert.rejects(ensureDraft(s.api, attempt, { prompt: "a" }, newId));
  await ensureDraft(s.api, attempt, { prompt: "b" }, newId);
  assert.equal(s.drafts.size, 1);
});
