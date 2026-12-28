export interface DraftAttempt {
  key: string;
  id: string;
}

/** Persist the attempt before sending it: a lost response must replay the same POST. */
export async function createOnboardingDraft<Body extends object, Draft>(
  body: Body,
  previous: DraftAttempt | null,
  remember: (attempt: DraftAttempt) => void,
  create: (request: Body & { request_id: string }) => Promise<Draft>,
  newId: () => string = () => crypto.randomUUID(),
): Promise<Draft> {
  const key = JSON.stringify(body);
  const attempt = previous?.key === key ? previous : { key, id: newId() };
  remember(attempt);
  return create({ ...body, request_id: attempt.id });
}

type GoalFields = { type: string; name: string; race_date?: string | null; distance_km?: number | null; target_time_seconds?: number | null };

/** POST /goals has no request id: after a lost response the goal is already saved, so an
 * identical one not yet used by a program is taken instead of creating a twin. */
export function savedOnboardingGoal<Goal extends GoalFields & { status: string; linked_program_ids: string[] }>(
  goals: Goal[],
  body: GoalFields,
): Goal | undefined {
  const same = (goal: Goal) => (["type", "name", "race_date", "distance_km", "target_time_seconds"] as const)
    .every((key) => (goal[key] ?? null) === (body[key] ?? null));
  return goals.find((goal) => goal.status === "active" && !goal.linked_program_ids.length && same(goal));
}
