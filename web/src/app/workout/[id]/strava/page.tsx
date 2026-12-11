"use client";

import { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/v2/Skeleton";
import { SessionStravaCmpScreen } from "@/components/v2/forma/containers";
import { useWorkoutSession, useWorkoutsForDate } from "@/lib/queries";

/** Orologio e Strava (mock-up `strava_cmp`) for a live Garmin-calendar workout. */
function WorkoutStravaContent() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const date = searchParams.get("date") ?? "";
  const workoutsQuery = useWorkoutsForDate(date, !!date);
  const workout = workoutsQuery.workouts.find((w) => String(w.scheduled_workout_id) === params.id) ?? null;
  const sessionQuery = useWorkoutSession(workout);
  const pending = !!date && (workoutsQuery.isPending || (!!workout && sessionQuery.isPending));
  return <SessionStravaCmpScreen session={sessionQuery.data ?? null} sessionPending={pending} back={`/workout/${params.id}?date=${date}`} />;
}

export default function WorkoutStravaPage() {
  return (
    <Suspense fallback={<Skeleton height={200} />}>
      <WorkoutStravaContent />
    </Suspense>
  );
}
