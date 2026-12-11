"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { SessionDetailBody } from "@/components/SessionDetailBody";
import { CorsaScreen } from "@/components/v2/forma/containers";
import { DeleteConfirmStrip, DeleteIconButton, DetailScaffold } from "@/components/DetailScaffold";
import { MoveControl } from "@/components/MoveControl";
import { matchPlannedActivities } from "@/components/OffPlanCard";
import { SessionVariantPanel } from "@/components/SessionVariantPanel";
import { SkeletonDetailBody } from "@/components/skeletons";
import { useMountOnce } from "@/lib/motion";
import {
  useApplyDeletion,
  useInvalidateCalendarData,
  useRescheduleWorkout,
  useStartSync,
  useStoredActivities,
  useStravaActivityMatch,
  useStravaStatus,
  useWorkoutSession,
  useWorkoutsForDate,
} from "@/lib/queries";
import { apiGet, ApiError } from "@/lib/apiClient";
import { formatFullDate } from "@/lib/format";
import { toDateKey } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";
import type { SyncJobStatus, TrainingSession } from "@/lib/types";

/** Detail view for a workout that comes straight from the Garmin calendar (no plan
 * imported -- see `web/src/app/(tabs)/week/page.tsx`'s `liveMode`). Unlike
 * `session/[id]`, there's no local index to key off of (no `plan.sessions` array), so
 * the route is keyed by the workout's own `scheduled_workout_id`, with the date passed
 * as a query param since the calendar is looked up by date. The step structure itself
 * comes from `useWorkoutSession` (Garmin's own copy of the workout, read back via
 * `get_workout_by_id`), so this renders the exact same `SessionDetailBody` an imported
 * plan's session does, instead of a thinner Strava-only stand-in. */
function WorkoutDetailContent() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const animate = useMountOnce(`workout-${params.id}`);
  const date = searchParams.get("date") ?? "";

  // Served from the cached week Settimana already loaded -- the workout is normally
  // already here, so this screen opens without waiting on Garmin at all.
  const workoutsQuery = useWorkoutsForDate(date, !!date);
  const workout = workoutsQuery.workouts.find((w) => String(w.scheduled_workout_id) === params.id) ?? null;

  const sessionQuery = useWorkoutSession(workout);
  const session = sessionQuery.data ?? null;
  useScreenReady(!!session || sessionQuery.isError || (!workout && !!date && !workoutsQuery.isPending && !workoutsQuery.isFetching));

  const stravaStatus = useStravaStatus();
  const matchQuery = useStravaActivityMatch(session, !!stravaStatus.data?.connected);
  const hasStravaMatch = !!stravaStatus.data?.connected && !!matchQuery.data?.matched;
  const storedActivities = useStoredActivities(date, date, !!date);
  const sameDayWorkouts = workoutsQuery.workouts.filter((w) => w.date === date);
  const workoutIndex = workout ? sameDayWorkouts.findIndex((w) => w.scheduled_workout_id === workout.scheduled_workout_id) : -1;
  const matchedStored = matchPlannedActivities(
    storedActivities.data?.activities ?? [],
    sameDayWorkouts.map((w) => w.sport)
  );
  const isDone = hasStravaMatch || Boolean(workoutIndex >= 0 && matchedStored.done[workoutIndex]);
  const todayKey = toDateKey(new Date());
  const isPast = !!workout && workout.date < todayKey;

  const applyDeletion = useApplyDeletion();
  const reschedule = useRescheduleWorkout();
  const startSync = useStartSync();
  const invalidateCalendar = useInvalidateCalendarData();
  const [applyingVariant, setApplyingVariant] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete() {
    if (!workout) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleteError(null);
    setIsDeleting(true);
    try {
      await applyDeletion.mutateAsync([workout]);
      router.push("/week");
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Non sono riuscito a cancellare l'allenamento.");
      setIsDeleting(false);
    }
  }

  async function applyGarminVariant(variant: TrainingSession): Promise<boolean> {
    if (!workout) return false;
    setApplyingVariant(true);
    setDeleteError(null);
    try {
      const { job_id } = await startSync.mutateAsync({
        to_create: [],
        changed: [
          {
            session: variant,
            scheduled_workout_id: workout.scheduled_workout_id,
            workout_id: workout.workout_id,
            workout_date: workout.date,
            workout_sport: workout.sport,
            workout_title: workout.title,
          },
        ],
      });
      for (let i = 0; i < 120; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const status = await apiGet<SyncJobStatus>(`/plan/sync/${job_id}`);
        if (status.status === "running") continue;
        const item = status.items[0];
        if (status.status === "done" && item?.status !== "failed") {
          invalidateCalendar();
          router.push(`/week?date=${workout.date}`);
          return true;
        }
        setDeleteError(item?.error ?? status.failure ?? "Aggiornamento su Garmin non riuscito.");
        return false;
      }
      setDeleteError("Aggiornamento su Garmin ancora in corso. Controlla il calendario fra poco.");
      return false;
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Non sono riuscito ad aggiornare Garmin.");
      return false;
    } finally {
      setApplyingVariant(false);
    }
  }

  // Only a genuinely finished, genuinely empty lookup means "not found" -- while the
  // week is still loading, the frame plus a loading body is the honest answer.
  if (!workout) {
    if (!date || workoutsQuery.isPending || workoutsQuery.isFetching) {
      return (
        <DetailScaffold backHref="/week" caption={date ? formatFullDate(date) : undefined}>
          <SkeletonDetailBody />
        </DetailScaffold>
      );
    }
    return (
      <DetailScaffold backHref="/week">
        <div className="empty" style={{ marginTop: 16 }}>
          <h2>Allenamento non trovato</h2>
          <p>Potrebbe essere stato spostato o eliminato dal calendario Garmin.</p>
          <div className="actions"><Link className="btn" href="/week" data-track="workout.id.week">Apri il calendario</Link></div>
        </div>
      </DetailScaffold>
    );
  }

  // A done workout opens as its run analysis (mock-up `corsa`), like a run from Forma.
  const doneActivityId = isDone ? ((workoutIndex >= 0 ? matchedStored.done[workoutIndex]?.activity_id : null) ?? matchQuery.data?.activity_id ?? null) : null;
  if (doneActivityId) {
    return <CorsaScreen activityId={doneActivityId} back={`/week?date=${workout.date}`} title={workout.title} stravaHref={`/workout/${params.id}/strava?date=${date}`} />;
  }

  return (
    <DetailScaffold
      backHref="/week"
      caption={`${formatFullDate(workout.date)} · dal calendario Garmin`}
      error={deleteError}
      actions={
        <>
          {/* Only once the step structure is here: the editor is seeded from it, and a
              pencil tapped before it lands would open an empty form. */}
          {session && (
            <Link data-track="workout.id.modifica-allenamento"
              href={`/workout/${params.id}/edit?date=${date}`}
              className="icon-btn"
              aria-label="Modifica allenamento"
            >
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
            </Link>
          )}
          <DeleteIconButton onClick={handleDelete} disabled={isDeleting} />
        </>
      }
      confirm={
        confirmDelete && (
          <DeleteConfirmStrip
            message="Eliminare questo allenamento dal calendario Garmin?"
            isDeleting={isDeleting}
            onConfirm={handleDelete}
            onCancel={() => setConfirmDelete(false)}
          />
        )
      }
      stickyBottom={
        <>
          {session && (
            <Link
              href={`/workout/${params.id}/edit?date=${date}`}
              className="btn"
              data-variant="primary"
              style={{ flex: 1 }}
              data-track="workout.id.edit-sticky"
            >
              Modifica
            </Link>
          )}
          {!(isPast && isDone) && (
            <MoveControl
              date={workout.date}
              minDate={todayKey}
              defaultTarget={isPast ? todayKey : workout.date}
              label={isPast && !isDone ? "Recupera" : "Sposta"}
              busy={reschedule.isPending}
              trackPrefix="workout"
              onMove={async (newDate) => {
                setDeleteError(null);
                try {
                  await reschedule.mutateAsync({ workout, newDate });
                  router.push(`/week?date=${newDate}`);
                } catch (err) {
                  setDeleteError(err instanceof ApiError ? err.message : "Non sono riuscito a spostare l'allenamento.");
                }
              }}
            />
          )}
        </>
      }
    >
      {isPast && !isDone && (
        <div className="notice" style={{ marginTop: 8 }}>
          <p>Seduta passata non svolta. Puoi spostarla a oggi o a un giorno futuro per recuperarla.</p>
        </div>
      )}
      {session ? (
        <>
          <SessionDetailBody
            session={session}
            animate={animate}
            hasStravaMatch={hasStravaMatch}
            matchData={matchQuery.data}
            stravaHref={`/workout/${params.id}/strava?date=${date}`}
          />
          {!isDone && (
            <div style={{ marginTop: 20 }}>
              <SessionVariantPanel
                session={session}
                onApply={applyGarminVariant}
                applyLabel="Applica su Garmin"
                applying={applyingVariant}
              />
            </div>
          )}
        </>
      ) : (
        // The step structure is a second Garmin read; the title/date above are already
        // on screen, so only the body waits.
        <SkeletonDetailBody />
      )}
    </DetailScaffold>
  );
}

export default function WorkoutDetailPage() {
  return (
    <Suspense fallback={<DetailScaffold backHref="/week"><SkeletonDetailBody /></DetailScaffold>}>
      <WorkoutDetailContent />
    </Suspense>
  );
}
