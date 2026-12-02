"use client";

import { useState } from "react";
import { useDeleteManualActivity } from "@/lib/queries";
import type { StoredActivity } from "@/lib/types";

const SOURCE_LABELS: Record<StoredActivity["source"], string> = {
  garmin: "misurate",
  strava: "da Strava",
  stima: "stimate",
  manual: "manuale (senza orologio)",
};

/** A workout done outside the plan -- a ride, a swim, tennis -- in its day on Settimana.
 * Not draggable and not editable: it already happened. It is here so the calendar
 * describes the week that took place, not only the one that was planned. */
export function OffPlanCard({ activity }: { activity: StoredActivity; animate?: boolean; delayMs?: number }) {
  const deleteMutation = useDeleteManualActivity();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const details = [
    `${Math.round(activity.minutes)} min`,
    activity.distance_km ? `${activity.distance_km.toLocaleString("it-IT", { maximumFractionDigits: 1 })} km` : null,
    `${activity.kcal} kcal ${SOURCE_LABELS[activity.source] ?? "stimate"}`,
  ].filter(Boolean);
  return (
    <div className="session-card" data-offplan style={{ "--sport": "var(--line-strong)" } as React.CSSProperties}>
      <span className="session-card-body">
        <span className="session-card-top" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            <span className="badge" data-tone={activity.source === "manual" ? "accent" : "ok"}>
              {activity.source === "manual" ? "Attività extra (senza orologio)" : "Svolto fuori piano"}
            </span>
            <span className="sport-tag" style={{ color: "var(--ink-2)" }}>{activity.label}</span>
          </span>
          {activity.source === "manual" && !confirmDelete && (
            <button
              type="button"
              className="btn"
              data-variant="quiet"
              data-size="sm"
              title="Elimina attività manuale"
              aria-label="Elimina attività manuale"
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setConfirmDelete(true);
              }}
              style={{ minHeight: 32, padding: "4px 8px" }}
            >
              ✕
            </button>
          )}
        </span>
        <span className="session-card-title">{activity.title || activity.label}</span>
        <span className="session-card-meta">{details.join(" · ")}</span>
        {confirmDelete && (
          <div className="confirm-strip" role="alertdialog" aria-label="Conferma eliminazione attività manuale">
            <span>Eliminare questa attività inserita manualmente?</span>
            <button
              type="button"
              className="btn"
              data-size="sm"
              data-variant="danger"
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                deleteMutation.mutate(activity.activity_id, { onSettled: () => setConfirmDelete(false) });
              }}
            >
              {deleteMutation.isPending ? "Elimino…" : "Elimina"}
            </button>
            <button
              type="button"
              className="btn"
              data-size="sm"
              data-variant="quiet"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setConfirmDelete(false);
              }}
            >
              Annulla
            </button>
          </div>
        )}
      </span>
    </div>
  );
}

/** A planned session's sport as the server's sport family, so a planned run and a Garmin
 * `running` activity count as the same workout. Mirrors `history.sport_family` for the
 * sports a plan uses. */
export function planFamily(sport: string | null | undefined): string {
  const s = (sport ?? "").toLowerCase();
  if (s.includes("run")) return "run";
  if (s.includes("cycl") || s.includes("bik") || s.includes("ride")) return "ride";
  if (s.includes("swim")) return "swim";
  if (s.includes("strength") || s.includes("weight")) return "strength";
  if (s.includes("walk")) return "walk";
  if (s.includes("hik")) return "hike";
  return s;
}

/** The day's activities that are not a planned session: each planned session of a sport
 * family takes one activity of that family; everything left is outside the plan. */
export function offPlanActivities(activities: StoredActivity[], plannedSports: (string | null | undefined)[]): StoredActivity[] {
  const slots = new Map<string, number>();
  for (const sport of plannedSports) {
    const family = planFamily(sport);
    slots.set(family, (slots.get(family) ?? 0) + 1);
  }
  return activities.filter((activity) => {
    const left = slots.get(activity.family) ?? 0;
    if (left > 0) {
      slots.set(activity.family, left - 1);
      return false;
    }
    return true;
  });
}

/** Which stored activity counts as each planned session of the day (same sport family,
 * in order), plus what is left over -- the off-plan ones. Unlike Strava matches this
 * needs no Strava: a run recorded only on Garmin still ticks its session off. */
export function matchPlannedActivities(
  activities: StoredActivity[],
  plannedSports: (string | null | undefined)[]
): { done: (StoredActivity | null)[]; offPlan: StoredActivity[] } {
  const left = [...activities];
  const done = plannedSports.map((sport) => {
    const family = planFamily(sport);
    const index = left.findIndex((a) => a.family === family);
    return index >= 0 ? left.splice(index, 1)[0] : null;
  });
  return { done, offPlan: left };
}
