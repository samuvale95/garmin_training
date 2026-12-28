"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { SessionDetailBody } from "@/components/SessionDetailBody";
import { CorsaScreen } from "@/components/v2/forma/containers";
import { ManualActivityDetail } from "@/components/ManualActivityDetail";
import { DeleteConfirmStrip, DeleteIconButton, DetailScaffold } from "@/components/DetailScaffold";
import { MoveControl } from "@/components/MoveControl";
import { matchPlannedActivities } from "@/components/OffPlanCard";
import { liveMatchSlot } from "@/lib/plannedActivities";
import { SkeletonDetailBody } from "@/components/skeletons";
import { Button } from "@/components/v2";
import { useMountOnce } from "@/lib/motion";
import {
  useApplyDeletion,
  useCalendarWorkout,
  usePlanQuery,
  useRescheduleWorkout,
  useSavePlanSession,
  useStoredActivities,
  useStravaActivityMatch,
  useStravaStatus,
  useWorkoutSession,
} from "@/lib/queries";
import { ApiError } from "@/lib/apiClient";
import { describeError, type ErrorAdvice } from "@/lib/errorText";
import { ErrorNotice } from "@/components/ErrorNotice";
import { formatFullDate } from "@/lib/format";
import { normalizeTitle } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";
import { useTodayKey } from "@/lib/today";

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
  const workoutsQuery = useCalendarWorkout(date, (w) => String(w.scheduled_workout_id) === params.id, !!date);
  const { workout, looking, unreadable, refetch } = workoutsQuery;

  const sessionQuery = useWorkoutSession(workout);
  const session = sessionQuery.data ?? null;
  useScreenReady(!!session || sessionQuery.isError || (!workout && !!date && !looking));

  const stravaStatus = useStravaStatus();
  const matchQuery = useStravaActivityMatch(session, !!stravaStatus.data?.connected);
  const hasStravaMatch = !!stravaStatus.data?.connected && !!matchQuery.data?.matched;
  const storedActivities = useStoredActivities(date, date, !!date, true);
  const sameDayWorkouts = workoutsQuery.workouts.filter((w) => w.date === date);
  const workoutIndex = workout ? sameDayWorkouts.findIndex((w) => w.scheduled_workout_id === workout.scheduled_workout_id) : -1;
  const recorded = (storedActivities.data?.activities ?? []).filter((a) => a.day === date);
  const matchedStored = matchPlannedActivities(recorded, sameDayWorkouts);
  const liveSlot = hasStravaMatch ? liveMatchSlot(recorded, sameDayWorkouts, matchedStored.done, matchQuery.data) : -1;
  const isDone = workoutIndex >= 0 && (Boolean(matchedStored.done[workoutIndex]) || liveSlot === workoutIndex);
  const todayKey = useTodayKey();

  const applyDeletion = useApplyDeletion();
  const reschedule = useRescheduleWorkout();
  const { data: plan } = usePlanQuery();
  // A workout Passo sent is that session: the database says which day it is on.
  const linkedId = workout?.passo_session_id;
  const linked = linkedId ? plan?.sessions.find((s) => s.id === linkedId) : undefined;
  const day = linked?.date ?? workout?.date ?? "";
  const behind = !!workout && !!linked && linked.date !== workout.date;
  const isPast = !!workout && day < todayKey;
  const save = useSavePlanSession();
  const [copyNeedsAck, setCopyNeedsAck] = useState<string[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<ErrorAdvice | string | null>(null);
  // Already in Passo (linked, or same day and title): open that one instead of copying it twice.
  const inPasso = linked ?? (workout
    ? plan?.sessions.find((s) => s.date === workout.date && normalizeTitle(s.title) === normalizeTitle(workout.title))
    : undefined);
  const passoId = linkedId ?? inPasso?.id;

  async function handleDelete() {
    if (!workout || isDeleting) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleteError(null);
    setIsDeleting(true);
    try {
      // The strip just confirmed says the linked session leaves the plan too.
      if (!(await applyDeletion.mutateAsync({ workouts: [workout], toldSessionIds: linkedId ? [linkedId] : [] }))) {
        setIsDeleting(false);
        setConfirmDelete(false);
        return;
      }
      router.push("/week");
    } catch (err) {
      setDeleteError(describeError(err, "Non sono riuscito a cancellare l’allenamento."));
      setIsDeleting(false);
    }
  }

  // Saved exactly as the watch has it (same day, title and steps), so the automatic
  // push recognises the workout already there instead of creating a second one.
  async function copyToPasso(acknowledge = false) {
    if (!workout || !session || save.isPending) return;
    setDeleteError(null);
    setCopyNeedsAck(null);
    try {
      const saved = await save.mutateAsync({ session: { ...session, id: undefined, plan_id: undefined, date: workout.date, title: workout.title }, acknowledge: acknowledge || undefined });
      router.push(`/session/${saved.id}?saved=1`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422 && err.message.startsWith("Conferma")) setCopyNeedsAck(err.details);
      else setDeleteError(describeError(err, "Non sono riuscito a copiarlo. Riprova."));
    }
  }

  // Only a genuinely finished, genuinely empty lookup means "not found" -- while the
  // week is still loading, the frame plus a loading body is the honest answer.
  if (!workout) {
    if (!date || looking) {
      return (
        <DetailScaffold backHref="/week" caption={date ? formatFullDate(date) : undefined} error={<ErrorNotice advice={deleteError} />}>
          <SkeletonDetailBody />
        </DetailScaffold>
      );
    }
    if (unreadable) {
      return (
        <DetailScaffold backHref="/week" caption={formatFullDate(date)} error={<ErrorNotice advice={deleteError} />}>
          <div className="empty" style={{ marginTop: 16 }}>
            <h2>Calendario non aggiornato</h2>
            <p>Non riesco a leggere il calendario Garmin. Controlla la connessione e riprova.</p>
            <div className="actions"><button type="button" className="btn" onClick={() => void refetch()} data-track="workout.id.retry">Riprova</button></div>
          </div>
        </DetailScaffold>
      );
    }
    // A refused Garmin write can leave the calendar already changed: keep saying why.
    return (
      <DetailScaffold backHref="/week" error={<ErrorNotice advice={deleteError} />}>
        <div className="empty" style={{ marginTop: 16 }}>
          <h2>Allenamento non trovato</h2>
          <p>Potrebbe essere stato spostato o eliminato dal calendario Garmin.</p>
          <div className="actions"><Link className="btn" href="/week" data-track="workout.id.week">Apri il calendario</Link></div>
        </div>
      </DetailScaffold>
    );
  }

  // A done workout opens as its run analysis (mock-up `corsa`), like a run from Forma.
  const doneActivity = workoutIndex >= 0 ? matchedStored.done[workoutIndex] : null;
  if (doneActivity?.source === "manual") {
    return <ManualActivityDetail activity={doneActivity} back={`/week?date=${workout.date}`} />;
  }
  const doneActivityId = isDone ? (doneActivity?.activity_id ?? matchQuery.data?.activity_id ?? null) : null;
  if (doneActivityId) {
    return <CorsaScreen activityId={doneActivityId} back={`/week?date=${workout.date}`} title={workout.title} stravaHref={`/workout/${params.id}/strava?date=${date}`} />;
  }

  return (
    <DetailScaffold
      backHref="/week"
      // While Garmin lags, that is the line that must be readable on a phone; the date is on the card.
      caption={behind ? "Garmin da aggiornare" : `${formatFullDate(day)} · dal calendario Garmin`}
      error={<ErrorNotice advice={deleteError} />}
      actions={<DeleteIconButton onClick={handleDelete} disabled={isDeleting} />}
      confirm={
        confirmDelete && (
          <DeleteConfirmStrip
            message={linkedId ? "La seduta viene tolta dal piano di Passo e da Garmin. Eliminarla?" : "Eliminare questo allenamento dal calendario Garmin?"}
            isDeleting={isDeleting}
            onConfirm={handleDelete}
            onCancel={() => setConfirmDelete(false)}
          />
        )
      }
      stickyBottom={
        <>
          {session && passoId && (
            <Link href={`/session/${passoId}`} className="btn" data-variant="primary" style={{ flex: 1 }} data-track="workout.id.open-passo">
              Apri in Passo
            </Link>
          )}
          {session && !passoId && !inPasso && (
            <Button inline style={{ flex: 1 }} busy={save.isPending} busyLabel="Copio…" onClick={() => void copyToPasso()} data-track="workout.id.copy">
              Copia in Passo
            </Button>
          )}
          {!(isPast && isDone) && (
            <MoveControl
              // The day Garmin shows: while it lags, choosing the session's day again completes the move.
              date={workout.date}
              minDate={todayKey}
              defaultTarget={isPast ? todayKey : day}
              label={isPast && !isDone ? "Recupera" : "Sposta"}
              busy={reschedule.isPending}
              trackPrefix="workout"
              onMove={async (newDate) => {
                setDeleteError(null);
                try {
                  if (!(await reschedule.mutateAsync({ workout, newDate }))) return;
                  router.push(`/week?date=${newDate}`);
                } catch (err) {
                  setDeleteError(describeError(err, "Non sono riuscito a spostare l'allenamento."));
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
          {!passoId && !inPasso && <p className="ux-muted" style={{ marginTop: 20 }}>Questo allenamento è solo su Garmin. Copialo in Passo per modificarlo.</p>}
          {copyNeedsAck && (
            <div className="notice" data-tone="warn" role="alert">
              <div className="stack" style={{ width: "100%", gap: 10 }}>
                <p style={{ margin: 0 }}>Non posso controllare tutto. {copyNeedsAck.join(" ")}</p>
                <Button variant="secondary" busy={save.isPending} onClick={() => void copyToPasso(true)} data-track="workout.id.copy-anyway">
                  Copia comunque
                </Button>
              </div>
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
