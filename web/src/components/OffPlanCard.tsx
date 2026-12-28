"use client";

import { ConfirmStrip } from "@/components/ConfirmStrip";
import { dis } from "@/lib/disabled";
import { useState } from "react";
import { formatDistance } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";
import { useDeleteManualActivity } from "@/lib/queries";
import type { StoredActivity } from "@/lib/types";
import { ALSO_DONE_BY, matchPlannedActivities, planFamily } from "@/lib/plannedActivities";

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
  const units = useDisplayUnits();
  const deleteMutation = useDeleteManualActivity();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const details = [
    `${Math.round(activity.minutes)} min`,
    activity.distance_km ? formatDistance(activity.distance_km, units) : null,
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
          <ConfirmStrip label="Conferma eliminazione attività manuale" busy={deleteMutation.isPending} onCancel={() => setConfirmDelete(false)}>
            <p>Eliminare questa attività inserita manualmente?</p>
            <button
              type="button"
              className="btn"
              data-size="sm"
              data-variant="danger"
              {...dis(deleteMutation.isPending, "in_caricamento")}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                deleteMutation.mutate(activity.activity_id, { onSettled: () => setConfirmDelete(false) });
              }}
            >
              {deleteMutation.isPending ? "Elimino…" : "Elimina"}
            </button>
            <button
              data-safe
              data-track="off-plan.cancel-delete"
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
          </ConfirmStrip>
        )}
      </span>
    </div>
  );
}

export { matchPlannedActivities, planFamily };

/** The day's activities that are not a planned session: each planned session of a sport
 * family takes one activity of that family; everything left is outside the plan. */
export function offPlanActivities(activities: StoredActivity[], plannedSports: (string | null | undefined)[]): StoredActivity[] {
  const slots = new Map<string, number>();
  for (const sport of plannedSports) {
    const family = planFamily(sport);
    slots.set(family, (slots.get(family) ?? 0) + 1);
  }
  const take = (family: string) => {
    const left = slots.get(family) ?? 0;
    if (left > 0) slots.set(family, left - 1);
    return left > 0;
  };
  const rest = activities.filter((activity) => !take(activity.family));
  // Sessions still open take the family that does them too (`ALSO_DONE_BY`).
  return rest.filter((activity) => !Object.entries(ALSO_DONE_BY).some(([planned, family]) => activity.family === family && take(planned)));
}
