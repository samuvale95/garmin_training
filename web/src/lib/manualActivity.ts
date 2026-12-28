import { formatDistanceInput, toKilometers } from "./format";
import type { DisplayUnits } from "./settings";
import type { ManualActivityIn, StoredActivity } from "./types";

export const MANUAL_ACTIVITY_SPORTS = [
  { id: "soccer", label: "Calcetto / Calcio", icon: "⚽" },
  { id: "beach_volleyball", label: "Beach Volley", icon: "🏐" },
  { id: "tennis", label: "Padel / Tennis", icon: "🎾" },
  { id: "strength_training", label: "Palestra / Pesi", icon: "🏋️" },
  { id: "calisthenics", label: "Calisthenics", icon: "🤸" },
  { id: "swimming", label: "Nuoto", icon: "🏊" },
  { id: "running", label: "Corsa libera", icon: "🏃" },
  { id: "cycling", label: "Bici", icon: "🚴" },
  { id: "other", label: "Altro sport", icon: "🎯" },
];

export function manualActivityHref(activity: Pick<StoredActivity, "day" | "activity_id">): string {
  return `/attivita/manuale/${activity.day}/${activity.activity_id}`;
}

/** The title saved when the user leaves the field empty. */
function defaultTitle(sportId: string): string {
  const sport = MANUAL_ACTIVITY_SPORTS.find((entry) => entry.id === sportId);
  return `${sport?.icon ?? "🏅"} ${sport?.label ?? "Attività"}`;
}

export interface ManualActivityForm {
  sport: string;
  day: string;
  durationMin: number;
  /** As typed, in the units on screen. */
  distance: string;
  title: string;
  rpe: number;
  notes: string;
}

/** The form for a new activity on `day`, or filled with the one being edited. */
export function manualActivityForm(activity: StoredActivity | undefined, day: string, units: DisplayUnits): ManualActivityForm {
  if (!activity) return { sport: "soccer", day, durationMin: 60, distance: "", title: "", rpe: 7, notes: "" };
  const sport = activity.sport ?? "other";
  return {
    sport,
    day: activity.day,
    durationMin: activity.minutes,
    distance: activity.distance_km == null ? "" : formatDistanceInput(activity.distance_km, units),
    // A title nobody typed stays empty, so that it follows a change of sport.
    title: activity.title === defaultTitle(sport) ? "" : activity.title,
    rpe: activity.rpe ?? 6,
    notes: activity.notes ?? "",
  };
}

export function manualActivityPayload(form: ManualActivityForm, units: DisplayUnits, activity?: StoredActivity): ManualActivityIn {
  // Miles are shown rounded: a distance left as it was keeps the stored kilometres.
  const unchanged = activity && form.distance === manualActivityForm(activity, form.day, units).distance;
  return {
    day: form.day,
    sport: form.sport,
    title: form.title.trim() || defaultTitle(form.sport),
    duration_min: Number(form.durationMin),
    distance_km: unchanged ? activity.distance_km : form.distance === "" ? null : toKilometers(Number(form.distance), units),
    rpe: form.rpe,
    notes: form.notes.trim() || null,
  };
}

/** A cached list of activities from `start` to `end` after `saved` was edited: the old copy
 * goes, the new one appears if its day is in the range. Which session it ticks off is the
 * server's to say again, so none is named until the list is read. */
export function withEditedActivity(list: StoredActivity[], start: string, end: string, saved: StoredActivity): StoredActivity[] {
  const rest = list.filter((a) => !(a.source === "manual" && a.activity_id === saved.activity_id));
  if (saved.day < start || saved.day > end) return rest;
  const activity = { ...saved };
  delete activity.plan_session_id;
  return [...rest, activity].sort((a, b) => a.day.localeCompare(b.day));
}
