"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { DiarioScreen, type DiarioVM } from "@/components/v2/oggi/Cibo";
import { diaryRows } from "@/components/v2/oggi/diary";
import { longDate } from "@/components/v2/oggi/model";
import { useCalendarAccess } from "@/lib/guards";
import { useFoodDay, useFoodHistory, useFuelTargets, useWeekWorkouts } from "@/lib/queries";
import { toDateKey, workoutsToSessions } from "@/lib/sessionVisuals";
import { usePassoStore } from "@/lib/store";
import { useTrainingSlot } from "@/lib/trainingHabits";
import { useScreenReady } from "@/lib/useScreenReady";

function Diario() {
  const params = useSearchParams();
  const date = params.get("date") ?? toDateKey(new Date());
  const access = useCalendarAccess({ redirectWhenEmpty: false });
  const liveMode = !access.plan && access.garminConnected;
  const workouts = useWeekWorkouts(new Date(`${date}T12:00:00`), liveMode);
  const sessions = access.plan ? access.plan.sessions : workoutsToSessions(workouts.data?.workouts ?? []);
  const manualWeight = usePassoStore((s) => s.manualWeight);
  const training = useTrainingSlot(date, access.ready);
  const fuel = useFuelTargets(date, sessions, manualWeight?.weightKg, access.ready && training.ready, training.slot);
  const day = useFoodDay(date);
  const history = useFoodHistory(14, date);

  const fuelDone = fuel.isSuccess || fuel.isError;
  const ready = (day.isSuccess || day.isError) && (fuelDone || (access.ready && training.ready && fuel.fetchStatus === "idle"));
  useScreenReady(ready);

  const totals = day.data?.totals;
  const vm: DiarioVM = {
    dateLabel: longDate(date).replace(/ \S+$/, ""),
    carb: { logged: totals?.carb_g ?? 0, target: fuel.data?.today.carb_g ?? null },
    protein: { logged: totals?.protein_g ?? 0, target: fuel.data?.today.protein_g ?? null },
    rows: diaryRows(fuel.data?.meals ?? [], day.data?.entries ?? [], date),
    history: history.data && history.data.days.length >= 2 ? { values: history.data.days.map((d) => d.carb_g), labels: [`${history.data.days.length} gg`, "oggi"] } : null,
    loading: !ready,
    error: day.isError || fuel.isError,
  };
  return <DiarioScreen vm={vm} />;
}

/** Diario (mock-up diario). */
export default function Page() {
  return (
    <Suspense>
      <Diario />
    </Suspense>
  );
}
