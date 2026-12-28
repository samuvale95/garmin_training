/** «Su misura» writes a goal and then a draft. A second try must find both again instead
 * of writing them twice, also when the first answer never arrived. */
import type { TrainingGoal } from "./programDrafts";
import type { ProgramDraft } from "./types";

export const ATTEMPT_KEY = "passo-su-misura-request";

export interface Attempt {
  goalId?: string;
  draft?: { key: string; requestId: string; id?: string };
}

export interface GoalBody {
  type: TrainingGoal["type"];
  name: string;
  sports: string[];
  priority: TrainingGoal["priority"];
  race_date?: string | null;
  distance_km?: number | null;
  target_time_seconds?: number | null;
}

export interface AttemptApi {
  listGoals: () => Promise<TrainingGoal[]>;
  createGoal: (body: GoalBody) => Promise<TrainingGoal>;
  updateGoal: (id: string, body: GoalBody & { expected_revision: number }) => Promise<TrainingGoal>;
  createDraft: (body: Record<string, unknown>) => Promise<ProgramDraft>;
  deleteDraft: (id: string) => Promise<unknown>;
}

export function readAttempt(): Attempt {
  try {
    return (JSON.parse(sessionStorage.getItem(ATTEMPT_KEY) ?? "null") as Attempt | null) ?? {};
  } catch {
    return {};
  }
}

export function writeAttempt(attempt: Attempt | null): void {
  try {
    if (attempt) sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(attempt));
    else sessionStorage.removeItem(ATTEMPT_KEY);
  } catch {
    // Storage blocked: the retry still looks for an identical goal on the server.
  }
}

const GOAL_FIELDS = ["type", "name", "priority", "race_date", "distance_km", "target_time_seconds"] as const;

function sameGoal(goal: TrainingGoal, body: GoalBody): boolean {
  return GOAL_FIELDS.every((field) => (goal[field] ?? null) === (body[field] ?? null))
    && goal.sports.join() === body.sports.join();
}

export async function ensureGoal(api: AttemptApi, attempt: Attempt, body: GoalBody): Promise<TrainingGoal> {
  const goals = (await api.listGoals()).filter((goal) => goal.status === "active");
  const mine = goals.find((goal) => goal.id === attempt.goalId);
  const goal = mine
    ? sameGoal(mine, body) ? mine : await api.updateGoal(mine.id, { ...body, expected_revision: mine.revision })
    : goals.find((existing) => sameGoal(existing, body)) ?? await api.createGoal(body);
  attempt.goalId = goal.id;
  writeAttempt(attempt);
  return goal;
}

/** The same choices keep the same `request_id`, so the server answers with the draft it
 * already has. Different choices replace the draft of the earlier try. */
export async function ensureDraft(api: AttemptApi, attempt: Attempt, body: Record<string, unknown>, newId: () => string): Promise<ProgramDraft> {
  const key = JSON.stringify(body);
  const old = attempt.draft;
  if (old && old.key !== key) {
    try {
      const id = old.id ?? (await api.createDraft({ ...(JSON.parse(old.key) as Record<string, unknown>), request_id: old.requestId })).id;
      await api.deleteDraft(id);
    } catch {
      // Already gone, or never made.
    }
  }
  const requestId = old?.key === key ? old.requestId : newId();
  attempt.draft = { key, requestId };
  writeAttempt(attempt); // before the request: its answer may get lost
  const draft = await api.createDraft({ ...body, request_id: requestId });
  attempt.draft = { key, requestId, id: draft.id };
  writeAttempt(attempt);
  return draft;
}
