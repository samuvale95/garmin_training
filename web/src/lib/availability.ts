import type { Availability } from "./types";

/**
 * What each screen declares about time, for `PUT /plan/constraints`. `null` is "no limit";
 * a field left out keeps what is saved.
 */

/** The "su misura" wizard: its top weekend choice reads "2 h+". */
export function wizardTimes(weekday: number, weekend: number, longDay: number) {
  return { max_daily_minutes: null, weekday_minutes: weekday, weekend_minutes: weekend >= 150 ? null : weekend, long_run_day: longDay };
}

/** Onboarding asks the weekday time only: "75" reads "75′+". */
export function onboardingTimes(weekdayTime: "45" | "60" | "75", longDay: number) {
  return { max_daily_minutes: null, weekday_minutes: weekdayTime === "75" ? null : Number(weekdayTime), long_run_day: longDay };
}

export const MAX_SPLIT_MINUTES = 600;

export function splitTimeFields(data: Pick<Availability, "weekday_minutes" | "weekend_minutes">) {
  return {
    weekday: String(data.weekday_minutes ?? ""),
    weekend: String(data.weekend_minutes ?? ""),
  };
}

/** Blank clears that day's limit. The constraints endpoint requires whole minutes. */
export function settingsTimes(weekday: string, weekend: string) {
  const weekday_minutes = weekday.trim() ? Number(weekday) : null;
  const weekend_minutes = weekend.trim() ? Number(weekend) : null;
  const valid = [weekday_minutes, weekend_minutes].every(
    (value) => value === null || (Number.isInteger(value) && value >= 1 && value <= MAX_SPLIT_MINUTES),
  );
  return valid ? { weekday_minutes, weekend_minutes } : null;
}


export function settingsAvailabilityPayload(
  revision: number,
  { days, minutes, weekday, weekend, sessions }: {
    days: number[];
    minutes: string;
    weekday: string;
    weekend: string;
    sessions: string;
  },
) {
  const times = settingsTimes(weekday, weekend);
  if (days.length === 0 || !times) return null;
  return {
    expected_revision: revision,
    // All seven go out as seven: null would mean "never declared".
    available_days: days,
    max_daily_minutes: minutes ? Number(minutes) : null,
    ...times,
    max_sessions_per_day: sessions ? Number(sessions) : null,
  };
}
