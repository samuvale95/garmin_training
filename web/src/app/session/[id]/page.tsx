"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { SessionDetailBody } from "@/components/SessionDetailBody";
import { ManualActivityDetail } from "@/components/ManualActivityDetail";
import { CorsaScreen } from "@/components/v2/forma/containers";
import { DeleteConfirmStrip, DeleteIconButton, DetailScaffold } from "@/components/DetailScaffold";
import { MoveControl } from "@/components/MoveControl";
import { matchPlannedActivities } from "@/components/OffPlanCard";
import { liveMatchSlot } from "@/lib/plannedActivities";
import { SessionVariantPanel } from "@/components/SessionVariantPanel";
import { PlanGate } from "@/components/v2/piano/PlanGate";
import { SkeletonDetailBody } from "@/components/skeletons";
import { useMountOnce } from "@/lib/motion";
import { useRequirePlan } from "@/lib/guards";
import { describeError } from "@/lib/errorText";
import { ErrorNotice } from "@/components/ErrorNotice";
import { FirstSessionMoment } from "@/components/v2/Moment";
import {
  findPlanSession,
  useGarminStatus,
  useRemoveSession,
  useStoredActivities,
  useStravaActivityMatch,
  useStravaStatus,
  useUpdateSession,
} from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { useMoveSession } from "@/lib/moveWarnings";
import { useTodayKey } from "@/lib/today";

function SessionDetail() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const todayKey = useTodayKey();
  const { plan, isHydrated } = useRequirePlan();
  useScreenReady(isHydrated);
  const animate = useMountOnce(`session-${params.id}`);
  const removeSession = useRemoveSession();
  const session = findPlanSession(plan, params.id);
  // Sessions are addressed by id; an old numeric link resolves once and moves to it.
  const sessionId = session?.id ?? params.id;
  useEffect(() => {
    if (session?.id && session.id !== params.id) router.replace(`/session/${session.id}`);
  }, [session?.id, params.id, router]);
  const stravaStatus = useStravaStatus();
  const matchQuery = useStravaActivityMatch(session, !!stravaStatus.data?.connected);
  const hasStravaMatch = !!stravaStatus.data?.connected && !!matchQuery.data?.matched;
  const sessionDate = session?.date ?? "";
  const storedActivities = useStoredActivities(sessionDate, sessionDate, !!sessionDate, true);

  const garminConnected = !!useGarminStatus().data?.connected;

  const { move: moveSession } = useMoveSession();
  const updateSession = useUpdateSession();

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<ReturnType<typeof describeError> | null>(null);

  // The plan lives in localStorage and is read one tick after mount, so on the first
  // paint we simply don't know it yet. Render the frame with a loading body rather than
  // nothing -- this used to be a `return null`, i.e. a blank near-black screen.
  if (!plan) {
    return (
      <DetailScaffold backHref="/week">
        {isHydrated ? null : <SkeletonDetailBody />}
      </DetailScaffold>
    );
  }

  if (!session) {
    return (
      <DetailScaffold backHref="/week">
        <div className="empty" style={{ marginTop: 16 }}>
          <h2>Seduta non trovata</h2>
          <p>Potrebbe essere stata spostata o eliminata. Il calendario mostra il piano aggiornato.</p>
          <div className="actions"><Link className="btn" href="/week" data-track="session.not-found">Apri il calendario</Link></div>
        </div>
      </DetailScaffold>
    );
  }

  const currentSession = session; // narrows the closures below to non-null, once
  const isPast = currentSession.date < todayKey;
  const sameDaySessions = plan.sessions.filter((s) => s.date === currentSession.date);
  const dayIndex = sameDaySessions.findIndex((s) => s.id === currentSession.id);
  const recorded = (storedActivities.data?.activities ?? []).filter((a) => a.day === currentSession.date);
  const matchedStored = matchPlannedActivities(recorded, sameDaySessions);
  const liveSlot = hasStravaMatch ? liveMatchSlot(recorded, sameDaySessions, matchedStored.done, matchQuery.data) : -1;
  const isDone = dayIndex >= 0 && (Boolean(matchedStored.done[dayIndex]) || liveSlot === dayIndex);

  // A done session opens as its run analysis (mock-up `corsa`), like a run from Forma.
  const doneActivity = dayIndex >= 0 ? matchedStored.done[dayIndex] : null;
  if (doneActivity?.source === "manual") {
    return <ManualActivityDetail activity={doneActivity} back={`/week?date=${currentSession.date}`} />;
  }
  const doneActivityId = isDone ? (doneActivity?.activity_id ?? matchQuery.data?.activity_id ?? null) : null;
  if (doneActivityId) {
    return <CorsaScreen activityId={doneActivityId} back={`/week?date=${currentSession.date}`} title={currentSession.title} stravaHref={`/session/${sessionId}/strava`} />;
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleteError(null);
    setIsDeleting(true);
    try {
      await removeSession.mutateAsync(sessionId);
      router.push("/week");
    } catch (err) {
      setDeleteError(describeError(err, "Non sono riuscito a cancellare l'allenamento."));
      setIsDeleting(false);
    }
  }

  return (
    <DetailScaffold
      backHref="/week"
      error={<ErrorNotice advice={deleteError} />}
      actions={<DeleteIconButton onClick={handleDelete} disabled={isDeleting} />}
      confirm={
        confirmDelete && (
          <DeleteConfirmStrip
            message={garminConnected ? "Eliminare questo allenamento dal piano e dal calendario Garmin?" : "Eliminare questo allenamento dal piano?"}
            isDeleting={isDeleting}
            onConfirm={handleDelete}
            onCancel={() => setConfirmDelete(false)}
          />
        )
      }
      stickyBottom={
        <>
          <Link className="btn" data-variant="primary" href={`/session/${sessionId}/edit`} data-track="session.edit" style={{ flex: 1 }}>
            Modifica
          </Link>
          {!(isPast && isDone) && (
            <MoveControl
              date={currentSession.date}
              minDate={todayKey}
              defaultTarget={isPast ? todayKey : currentSession.date}
              label={isPast && !isDone ? "Recupera" : "Sposta"}
              busy={false}
              trackPrefix="session"
              onMove={(date) => {
                moveSession(sessionId, currentSession.date, date);
                router.push(`/week?date=${date}`);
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
      <FirstSessionMoment session={currentSession} onlyOne={plan.sessions.length === 1} />
      <SessionDetailBody
        session={currentSession}
        animate={animate}
        hasStravaMatch={hasStravaMatch}
        matchData={matchQuery.data}
        stravaHref={`/session/${sessionId}/strava`}
      />
      {!isDone && (
        <div style={{ marginTop: 20 }}>
          <SessionVariantPanel
            session={currentSession}
            sessionId={sessionId}
            onApply={(variant) =>
              updateSession(sessionId, (prev) => ({
                ...prev,
                sport: variant.sport,
                title: variant.title,
                description: variant.description ?? null,
                steps: variant.steps,
                is_short_active: false,
              }))
            }
          />
        </div>
      )}
    </DetailScaffold>
  );
}

export default function SessionDetailPage() {
  return (
    <PlanGate>
      <SessionDetail />
    </PlanGate>
  );
}
