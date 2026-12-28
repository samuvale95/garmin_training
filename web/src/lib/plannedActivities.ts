import type { StoredActivity, StravaActivityMatch } from "./types";

/** A planned session's sport as the server's sport family, so a planned run and a Garmin
 * `running` activity count as the same workout. Mirrors `history.sport_family` for the
 * sports a plan uses. */
export function planFamily(sport: string | null | undefined): string {
  const s = (sport ?? "").toLowerCase();
  // Whole names: "street_workout" is calisthenics, and these two may be cardio too, so
  // they only ever count for strength.
  if (s === "workout" || s === "crossfit" || s === "fitness_equipment") return "strength";
  if (s.includes("calisthenic") || s.includes("street_workout")) return "calisthenics";
  if (s.includes("run")) return "run";
  if (s.includes("cycl") || s.includes("bik") || s.includes("ride")) return "ride";
  if (s.includes("swim")) return "swim";
  if (s.includes("strength") || s.includes("weight")) return "strength";
  if (s.includes("walk")) return "walk";
  if (s.includes("hik")) return "hike";
  return s;
}

/** A planned family that another family's recording does too, once the sessions of that
 * family have had theirs. Twin of `programs.ALSO_DONE_BY`. */
export const ALSO_DONE_BY: Record<string, string> = { calisthenics: "strength" };

/** Whether a recording of this family can do a session of this sport. */
export function doesSport(family: string, sport: string | null | undefined): boolean {
  const planned = planFamily(sport);
  return family === planned || family === ALSO_DONE_BY[planned];
}

/** A planned session, or a Garmin calendar entry that may stand for one. */
export interface PlannedSlot {
  id?: string | null;
  passo_session_id?: string | null;
  sport?: string | null;
}

/** Which stored activity counts as each planned session of the day, plus what is left
 * over -- the off-plan ones. For a Passo session the server has already decided
 * (`plan_session_id`), the same answer that says whether it may still move; the rule is
 * `programs._session_activities`, shared as tests/fixtures/activity_matching.json. An
 * activity with a session belongs to it alone, shown or not. A calendar entry with no
 * session takes an unclaimed activity of its sport family, in order; after all of those,
 * one still open takes the family that does it too (`ALSO_DONE_BY`). */
export function matchPlannedActivities(
  activities: StoredActivity[],
  planned: PlannedSlot[]
): { done: (StoredActivity | null)[]; offPlan: StoredActivity[] } {
  const left = [...activities];
  const take = (matches: (activity: StoredActivity) => boolean) => {
    const index = left.findIndex(matches);
    return index >= 0 ? left.splice(index, 1)[0] : null;
  };
  const ids = planned.map((slot) => slot.id ?? slot.passo_session_id);
  const done = ids.map((id) => (id ? take((a) => a.plan_session_id === id) : null));
  for (const familyOf of [planFamily, (sport: string | null | undefined) => ALSO_DONE_BY[planFamily(sport)]]) {
    planned.forEach((slot, i) => {
      if (done[i]) return;
      const family = familyOf(slot.sport);
      // `undefined`: an answer cached from before the server said which session it is.
      done[i] = take((a) => a.family === family && (ids[i] ? a.plan_session_id === undefined : !a.plan_session_id));
    });
  }
  return { done, offPlan: left };
}

/** Whether a recording read live (Garmin or Strava) is still free: not one the server gave
 * to a session, nor -- if it is not imported yet -- possibly a second copy of one. */
export function unclaimedRecording(
  activities: StoredActivity[],
  recording: { activity_id: number; sport: string },
  source: StoredActivity["source"] = "garmin"
): boolean {
  const stored = activities.find((a) => a.source === source && a.activity_id === recording.activity_id);
  if (stored) return !stored.plan_session_id;
  return !activities.some((a) => a.plan_session_id && a.family === planFamily(recording.sport));
}

/** The one slot of the day the live Strava match ticks off, after the recorded activities
 * (`done`, from `matchPlannedActivities` on the same day), or -1. One activity, one session:
 * a recorded one is the server's to assign; one not imported yet waits while a recording of
 * its sport already counts, which it may be a copy of. */
export function liveMatchSlot(
  activities: StoredActivity[],
  planned: PlannedSlot[],
  done: (StoredActivity | null)[],
  match: StravaActivityMatch | null | undefined
): number {
  if (!match?.matched) return -1;
  if (activities.some((a) => a.source === "strava" && a.activity_id === match.activity_id)) return -1;
  // No family: an answer cached from before the server sent it.
  const family = match.family;
  const counted = activities.some((a) => (a.plan_session_id || done.includes(a)) && (!family || a.family === family));
  if (counted) return -1;
  const open = (fits: (sport: string | null | undefined) => boolean) => planned.findIndex((slot, i) => !done[i] && fits(slot.sport));
  if (!family) return open(() => true);
  const own = open((sport) => planFamily(sport) === family);
  return own >= 0 ? own : open((sport) => doesSport(family, sport));
}

/** The live recordings (read from the watch, maybe not imported yet) that may stand for
 * this planned session: of a sport family that does it, and free. `day`: that day's
 * sessions, whose open ones of the recording's own family take it first. */
export function freeRecordings<R extends { activity_id: number; sport: string }>(
  activities: StoredActivity[],
  recordings: R[],
  planned: PlannedSlot | null | undefined,
  day: PlannedSlot[] = []
): R[] {
  if (!planned) return [];
  const family = planFamily(planned.sport);
  const free = recordings.filter((r) => unclaimedRecording(activities, r));
  const own = free.filter((r) => planFamily(r.sport) === family);
  const other = ALSO_DONE_BY[family];
  if (!other) return own;
  const done = matchPlannedActivities(activities, day).done;
  const first = day.filter((slot, i) => !done[i] && planFamily(slot.sport) === other).length;
  return [...own, ...free.filter((r) => planFamily(r.sport) === other).slice(first)];
}

/** Whether the first session of a day is done: by the activity the server gave it, the live
 * Strava match, or a free recording of its sport. `planned` and `activities`: that day's. */
export function firstSessionDone(
  activities: StoredActivity[],
  planned: PlannedSlot[],
  recordings: { activity_id: number; sport: string }[],
  match: StravaActivityMatch | null | undefined
): boolean {
  const done = matchPlannedActivities(activities, planned).done;
  return !!done[0] || liveMatchSlot(activities, planned, done, match) === 0 || freeRecordings(activities, recordings, planned[0], planned).length > 0;
}

/** The sessions with no recording of their day and of a family that does them, one
 * recording each: of its own family first. */
export function withoutRecording<S extends { date: string; sport?: string | null }>(
  sessions: S[],
  recordings: { date: string; sport: string }[]
): S[] {
  const left = [...recordings];
  const recorded = new Set<S>();
  for (const familyOf of [planFamily, (sport: string | null | undefined) => ALSO_DONE_BY[planFamily(sport)]]) {
    for (const session of sessions) {
      if (recorded.has(session)) continue;
      const family = familyOf(session.sport);
      const index = left.findIndex((r) => r.date === session.date && planFamily(r.sport) === family);
      if (index < 0) continue;
      left.splice(index, 1);
      recorded.add(session);
    }
  }
  return sessions.filter((session) => !recorded.has(session));
}
