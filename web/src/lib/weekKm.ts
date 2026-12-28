import { planFamily } from "./plannedActivities";

/** What a distance adds to "km of running": bikes and swims keep their own distance on
 * their row and stay out of the weekly total. */
export function runningKm(sport: string | null | undefined, km: number): number {
  return planFamily(sport) === "run" ? km : 0;
}
