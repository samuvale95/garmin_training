"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { FestaScreen } from "@/components/v2/oggi/Cibo";
import { Skeleton } from "@/components/v2";
import { completedWeek } from "@/lib/completedWeek";
import { useActivities, useWeekSummary } from "@/lib/queries";
import { parseDateKey, shiftDateKey, toDateKey, weekBounds } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";
import { useTodayKey } from "@/lib/today";

/** Settimana completa (mock-up festa), from the week summary and this week's runs. */
export default function FestaPage() {
  const { start, end } = weekBounds(parseDateKey(useTodayKey())!);
  const monday = toDateKey(start);
  const sunday = toDateKey(end);
  const summary = useWeekSummary(monday);
  const activities = useActivities(monday, sunday);
  const ready = summary.isSuccess || summary.isError;
  useScreenReady(ready);
  const done = completedWeek(summary.data);
  // Opened by address, or a session has since changed: there is nothing to celebrate.
  const notComplete = !!summary.data && !summary.isFetching && !done;
  const router = useRouter();
  useEffect(() => {
    if (notComplete) router.replace("/today");
  }, [notComplete, router]);
  if (!summary.data || !done) {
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
  return <FestaScreen vm={{ streak: ws.streak_weeks, ...done, days }} />;
}
