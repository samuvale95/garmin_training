"use client";

import { FestaScreen } from "@/components/v2/oggi/Cibo";
import { Skeleton } from "@/components/v2";
import { useActivities, useWeekSummary } from "@/lib/queries";
import { shiftDateKey, toDateKey, weekBounds } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";

/** Settimana completa (mock-up festa), from the week summary and this week's runs. */
export default function FestaPage() {
  const { start, end } = weekBounds(new Date());
  const monday = toDateKey(start);
  const sunday = toDateKey(end);
  const summary = useWeekSummary(monday);
  const activities = useActivities(monday, sunday);
  const ready = summary.isSuccess || summary.isError;
  useScreenReady(ready);
  if (!summary.data) {
    return summary.isError ? (
      <p className="ui-pad t-muted" role="alert">
        Il riepilogo della settimana non è disponibile ora.
      </p>
    ) : (
      <div className="ui-pad">
        <Skeleton height={320} radius={26} />
      </div>
    );
  }
  const days = Array.from({ length: 7 }, (_, i) => (activities.data?.activities ?? []).some((a) => a.date === shiftDateKey(monday, i)));
  const ws = summary.data;
  return <FestaScreen vm={{ streak: ws.streak_weeks, done: ws.done_sessions, planned: ws.planned_sessions, minutes: ws.done_minutes, days }} />;
}
