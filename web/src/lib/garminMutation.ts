import { ApiError } from "./apiFailure";
import type { DeleteResult, ExternalWorkout, RescheduleResult, ScheduledWorkout } from "./types";

export type ConfirmGarmin = (workouts: ExternalWorkout[]) => Promise<boolean>;

/** What the user has agreed to: Garmin workouts Passo did not create, and Passo sessions
 * that change too. The server writes nothing about either unless it is named here. */
export interface GarminConfirmed {
  external: number[];
  sessions: string[];
}

function question(error: unknown): { category: "external_workout" | "passo_session"; workouts: ExternalWorkout[] } | null {
  if (!error || typeof error !== "object") return null;
  const { status, category, workouts } = error as { status?: number; category?: string; workouts?: ExternalWorkout[] };
  if (status !== 409 || (category !== "external_workout" && category !== "passo_session")) return null;
  if (!Array.isArray(workouts) || !workouts.length) return null;
  if (!workouts.every((item) => item && Number.isSafeInteger(item.workout_id) && typeof item.title === "string" && typeof item.date === "string")) return null;
  return { category, workouts };
}

/** `told`: the Passo sessions the screen has already said would change. */
export async function confirmGarminMutation<T>(
  send: (confirmed: GarminConfirmed) => Promise<T>,
  confirm: ConfirmGarmin,
  told: string[] = [],
): Promise<T | null> {
  let confirmed: GarminConfirmed = { external: [], sessions: told };
  for (;;) {
    try {
      return await send(confirmed);
    } catch (error) {
      const asked = question(error);
      if (!asked) throw error;
      // Several entries can share a workout: the server wants each id once.
      const external = asked.category === "external_workout" ? [...new Set(asked.workouts.map((item) => item.workout_id))] : confirmed.external;
      const sessions = [...new Set([...confirmed.sessions, ...asked.workouts.flatMap((item) => (item.passo_session_id ? [item.passo_session_id] : []))])];
      // Ask again only about something new: a repeated refusal is an answer.
      const news = sessions.length > confirmed.sessions.length || external.some((id) => !confirmed.external.includes(id));
      if (!news) throw error;
      if (!(await confirm(asked.workouts))) return null;
      confirmed = { external, sessions };
    }
  }
}

export function requireGarminMove(result: RescheduleResult): RescheduleResult {
  if (result.success !== true) throw new ApiError(502, { category: "server_error", message: result.error || "Garmin non ha spostato l’allenamento.", details: [] });
  return result;
}

export function requireGarminDeletions(workouts: ScheduledWorkout[], results: DeleteResult[]): DeleteResult[] {
  const failures = workouts.flatMap((workout) => {
    const result = results.find((item) => item.workout.scheduled_workout_id === workout.scheduled_workout_id && item.workout.workout_id === workout.workout_id);
    return result?.success === true ? [] : [`${workout.title} · ${workout.date}: ${result?.error || "Eliminazione non riuscita."}`];
  });
  if (failures.length) throw new ApiError(502, { category: "server_error", message: failures.join(" "), details: [] });
  return results;
}
