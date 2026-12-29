/** The seven days under Oggi, Monday to Sunday, from what the app already reads: the
 * sessions of the active programs (or the Garmin calendar) and the recorded activities.
 * A day is «fatta» only for something that was recorded, matched as on Piano. */

import { freeRecordings, liveMatchSlot, matchPlannedActivities, type PlannedSlot } from "@/lib/plannedActivities";
import { effectiveTitle, sessionDurationMinutes, shiftDateKey, type DisplaySession } from "@/lib/sessionVisuals";
import type { CompletedActivity, StoredActivity, StravaActivityMatch, TrainingSession } from "@/lib/types";
import { minutesText } from "./model";

export type DayMark = "none" | "planned" | "done" | "missed" | "rest";

export interface WeekDayVM {
  key: string;
  letter: string;
  day: number;
  /** "Domani, giovedì 14". */
  when: string;
  what: string;
  mark: DayMark;
  today: boolean;
  href: string;
}

export interface WeekVM {
  days: WeekDayVM[];
}

export interface WeekInput {
  mondayKey: string;
  todayKey: string;
  /** Sessions of the active programs only, or the Garmin calendar entries. */
  sessions: readonly DisplaySession[];
  /** An active program says which days are rest. */
  hasPlan: boolean;
  /** Recorded activities of the week. */
  activities: readonly StoredActivity[];
  /** Recordings read from the watch, maybe not imported yet. */
  recordings?: readonly CompletedActivity[];
  strava?: Record<string, StravaActivityMatch>;
  /** Today's sessions as the card above judges them. */
  todayDone?: readonly boolean[];
  /** Whether what is known of this past day is enough to call a session missed. */
  canMiss: (dateKey: string) => boolean;
  /** Where today's session opens. */
  todayHref?: string | null;
}

export const WEEK_LETTERS = ["L", "M", "M", "G", "V", "S", "D"] as const;
const WEEKDAYS = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Which of the day's sessions have a recording that does them. */
function doneSlots(input: WeekInput, key: string, planned: readonly DisplaySession[]): boolean[] {
  if (planned.length === 0) return [];
  if (key === input.todayKey && input.todayDone) return planned.map((_, i) => !!input.todayDone![i]);
  const recorded = input.activities.filter((a) => a.day === key);
  const slots = planned as readonly (PlannedSlot & DisplaySession)[];
  const matched = matchPlannedActivities(recorded, [...slots]).done;
  const strava = liveMatchSlot(recorded, [...slots], matched, input.strava?.[key]);
  const left = (input.recordings ?? []).filter((r) => r.date === key);
  return slots.map((slot, i) => {
    if (matched[i] || strava === i) return true;
    const free = freeRecordings(recorded, left, slot, [...slots])[0];
    if (!free) return false;
    left.splice(left.indexOf(free), 1);
    return true;
  });
}

export function buildWeek(input: WeekInput): WeekVM {
  const dates = input.sessions.map((s) => s.date).sort();
  const first = dates[0];
  const last = dates[dates.length - 1];
  const tomorrowKey = shiftDateKey(input.todayKey, 1);
  const yesterdayKey = shiftDateKey(input.todayKey, -1);

  const days = Array.from({ length: 7 }, (_, i): WeekDayVM => {
    const key = shiftDateKey(input.mondayKey, i);
    const day = Number(key.slice(8));
    const planned = input.sessions.filter((s) => s.date === key);
    const done = doneSlots(input, key, planned);
    const count = done.filter(Boolean).length;
    const past = key < input.todayKey;
    let what: string;
    let mark: DayMark;

    if (planned.length > 0) {
      what = planned.map((s) => effectiveTitle(s as TrainingSession)).join(" + ");
      if (key === input.todayKey && planned.length === 1) {
        const minutes = Math.round(sessionDurationMinutes(planned[0]));
        if (minutes > 0) what += ` · ${minutesText(minutes)}`;
      }
      if (count > 0 && count < planned.length) what += ` · ${count} di ${planned.length} fatte`;
      mark = count === planned.length || (past && count > 0) ? "done" : !past ? "planned" : input.canMiss(key) ? "missed" : "none";
    } else {
      const recorded = [
        ...input.activities.filter((a) => a.day === key).map((a) => a.title || a.label),
        ...(input.recordings ?? [])
          .filter((r) => r.date === key && !input.activities.some((a) => a.activity_id === r.activity_id))
          .map(() => "Attività registrata"),
      ];
      const rest = input.hasPlan && !!first && key >= first && key <= last;
      what = recorded.length ? recorded.join(" + ") : rest ? "Riposo" : "Nessuna seduta";
      mark = recorded.length ? "done" : rest ? "rest" : "none";
    }

    const relative = key === yesterdayKey ? "Ieri" : key === input.todayKey ? "Oggi" : key === tomorrowKey ? "Domani" : null;
    const name = `${WEEKDAYS[i]} ${day}`;
    return {
      key,
      letter: WEEK_LETTERS[i],
      day,
      when: relative ? `${relative}, ${name}` : capital(name),
      what,
      mark,
      today: key === input.todayKey,
      href: key === input.todayKey && input.todayHref ? input.todayHref : `/week?date=${key}`,
    };
  });
  return { days };
}
