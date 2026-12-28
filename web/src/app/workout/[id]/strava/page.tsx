"use client";

import { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/v2/Skeleton";
import { SessionStravaCmpScreen } from "@/components/v2/forma/containers";
import { useCalendarWorkout, useWorkoutSession } from "@/lib/queries";

/** Orologio e Strava (mock-up `strava_cmp`) for a live Garmin-calendar workout. */
function WorkoutStravaContent() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const date = searchParams.get("date") ?? "";
  const { workout, looking } = useCalendarWorkout(date, (w) => String(w.scheduled_workout_id) === params.id, !!date);
  const sessionQuery = useWorkoutSession(workout);
  const pending = !!date && (looking || (!!workout && sessionQuery.isPending));
  return <SessionStravaCmpScreen session={sessionQuery.data ?? null} sessionPending={pending} back={`/workout/${params.id}?date=${date}`} />;
}

export default function WorkoutStravaPage() {
  return (
    <Suspense fallback={<Skeleton height={200} />}>
      <WorkoutStravaContent />
    </Suspense>
  );
}
