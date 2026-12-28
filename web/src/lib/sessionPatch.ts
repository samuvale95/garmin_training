/** The body of `PATCH /plan/sessions/{id}`: the content always, the rest only when it
 * changed. An unchanged field left out matters: on a sport change the server drops the
 * old sport's pool length and short version, and sending them back would restore them. */
import type { TrainingSession } from "./types";

type Core = Pick<TrainingSession, "date" | "sport" | "title" | "description" | "steps">;
export type SessionPatchBody = Core &
  Partial<Pick<TrainingSession, "min_duration_minutes" | "pool_length_m" | "short_variant" | "is_short_active">> & {
    priority?: "key" | "flexible";
  };

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** The server knows two priorities. */
const priority = (value: TrainingSession["priority"]) => (value === "key" ? "key" : "flexible");

export function sessionPatch(before: TrainingSession | undefined, after: TrainingSession): SessionPatchBody {
  const body: SessionPatchBody = {
    date: after.date,
    sport: after.sport,
    title: after.title,
    description: after.description ?? null,
    steps: after.steps,
  };
  if (!before) return body;
  if (priority(before.priority) !== priority(after.priority)) body.priority = priority(after.priority);
  if (!same(before.min_duration_minutes, after.min_duration_minutes)) body.min_duration_minutes = after.min_duration_minutes ?? null;
  if (!same(before.pool_length_m, after.pool_length_m)) body.pool_length_m = after.pool_length_m ?? null;
  if (!same(before.short_variant, after.short_variant)) body.short_variant = after.short_variant ?? null;
  // New steps also say which version is shown, even if this tab's copy of the flag is old.
  if (!!before.is_short_active !== !!after.is_short_active || !same(before.steps, after.steps)) body.is_short_active = !!after.is_short_active;
  return body;
}
