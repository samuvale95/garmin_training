"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { EmptyState, Button, Skeleton } from "@/components/v2";
import { DayDetailView, MissedView, MoveSheet } from "@/components/v2/piano/DayScreens";
import pianoStyles from "@/components/v2/piano/piano.module.css";
import { ErrorNotice } from "@/components/ErrorNotice";
import { PlanGate } from "@/components/v2/piano/PlanGate";
import { useMoveFlow, type MoveTarget } from "@/components/v2/piano/useMoveFlow";
import { dayTitle, planWeekLabel, finalPace, heroLines, sessionDetailMetrics, sessionPhases, sessionSegments, weekdayName } from "@/components/v2/piano/sessionInfo";
import { matchPlannedActivities } from "@/components/OffPlanCard";
import { useCalendarAccess } from "@/lib/guards";
import { evaluateSessionSchedule } from "@/lib/moveWarnings";
import { useStoredActivities, useWorkoutSession, useCalendarWorkout } from "@/lib/queries";
import { effectiveDescription, effectiveTitle, weekBounds, shiftDateKey, toDateKey, type DisplaySession } from "@/lib/sessionVisuals";
import { useDisplayUnits } from "@/lib/settings";
import { useScreenReady } from "@/lib/useScreenReady";
import { useTodayKey } from "@/lib/today";

const SPORT_KICKER: Record<string, string> = { running: "corsa", cycling: "bici", swimming: "nuoto", strength_training: "forza", calisthenics: "calisthenics" };

function DayContent() {
  const { day } = useParams<{ day: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day ?? "");
  const todayKey = useTodayKey();
  const key = valid ? day : todayKey;
  const units = useDisplayUnits();
  const access = useCalendarAccess({ redirectWhenEmpty: false });
  const liveMode = !access.plan && access.garminConnected;
  const dayWorkouts = useCalendarWorkout(key, (w) => !params.get("w") || String(w.scheduled_workout_id) === params.get("w"), liveMode && valid);
  const stored = useStoredActivities(key, key, access.ready && valid);

  const planSession = access.plan?.sessions.find((x) => x.date === key && (!params.get("s") || x.id === params.get("s"))) ?? null;
  const workout = liveMode ? dayWorkouts.workout : null;
  const workoutSession = useWorkoutSession(workout, !!workout);
  const session: DisplaySession | null = planSession ?? workoutSession.data ?? workout ?? null;

  // Busy days around it, for the strip and the recovery suggestion.
  const busyDays = useMemo(() => {
    const set = new Set<string>();
    for (const x of access.plan?.sessions ?? []) set.add(x.date);
    for (const w of dayWorkouts.data?.workouts ?? []) set.add(w.date);
    return set;
  }, [access.plan, dayWorkouts.data]);

  const target: MoveTarget | null = session ? { date: key, planSession: planSession ?? undefined, workout: workout ?? undefined } : null;
  const flow = useMoveFlow(target, busyDays, () => router.push(`/week?date=${key}`));

  const { done } = matchPlannedActivities(stored.data?.activities ?? [], session ? [planSession ?? workout ?? session] : []);
  const isDone = !!done[0];
  const missed = !!session && key < todayKey && !isDone;

  // Missed: the first free day from today, checked before it is offered.
  const recoverKey = useMemo(() => {
    for (let i = 0; i < 7; i++) {
      const k = shiftDateKey(todayKey, i);
      if (!busyDays.has(k)) return k;
    }
    return null;
  }, [busyDays, todayKey]);
  const [recoverWarning, setRecoverWarning] = useState<string | null>(null);
  useEffect(() => {
    if (!missed || !recoverKey || !planSession) return;
    let live = true;
    evaluateSessionSchedule({ session_id: planSession.id ?? null, date: recoverKey, sport: planSession.sport, title: planSession.title, steps: planSession.steps, priority: planSession.priority ?? null })
      .then((r) => live && setRecoverWarning(r.warnings[0]?.message ?? null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [missed, recoverKey, planSession]);

  // A done session's page is its analysis.
  const doneHref = isDone ? (planSession?.id ? `/session/${planSession.id}` : workout ? `/workout/${workout.scheduled_workout_id}?date=${key}` : null) : null;
  useEffect(() => {
    if (doneHref) router.replace(doneHref);
  }, [doneHref, router]);

  const ready = access.ready && (!liveMode || !dayWorkouts.looking) && (!workout || !workoutSession.isPending);
  useScreenReady(ready);

  const title = dayTitle(key);
  if (!ready) {
    return (
      <div style={{ padding: 16, display: "grid", gap: 12 }} aria-busy="true">
        <Skeleton height={44} />
        <Skeleton height={260} radius={26} />
        <Skeleton height={160} radius={26} />
      </div>
    );
  }

  if (!valid || !session) {
    return (
      <>
        {/* A move refused half-way leaves this day without its session: say why. */}
        <ErrorNotice advice={flow.error} className={pianoStyles.alert} />
        <EmptyState
          art="riposo"
          title={valid ? `${title}: riposo` : "Giorno non trovato"}
          body={valid ? "Nessuna seduta in programma. Il riposo è parte del piano." : "Questo indirizzo non indica un giorno."}
          action={
            <Button href="/week" data-track="day.back-week">
              Torna al piano
            </Button>
          }
        />
      </>
    );
  }

  if (missed) {
    return (
      <>
        <MissedView
          title={title}
          sub="Saltata"
          sessionTitle={effectiveTitle(session)}
          recover={recoverKey ? { key: recoverKey, free: true, warning: recoverWarning } : null}
          busy={flow.moving}
          error={flow.error}
          onRecover={() => recoverKey && flow.moveTo(recoverKey)}
          onLeave={() => router.push(`/week?date=${key}`)}
          onPick={() => flow.openSheet("sposta")}
        />
        <MoveSheet {...flow.sheet} />
      </>
    );
  }

  const segments = sessionSegments(session, units);
  const metrics = sessionDetailMetrics(session, units);
  const phases = sessionPhases(session, metrics, units);
  const kicker = `${key === todayKey ? "Oggi" : weekdayName(key).replace(/^./, (c) => c.toUpperCase())}, ${SPORT_KICKER[session.sport] ?? "seduta"}`;
  return (
    <>
      <DayDetailView
        title={title}
        sub={access.plan ? planWeekLabel(access.plan.sessions, toDateKey(weekBounds(new Date(`${key}T12:00:00`)).start))?.replace(/ di \d+$/, "") : undefined}
        kicker={kicker}
        heroLines={heroLines(session)}
        minutes={metrics.minutes}
        estimatedDuration={metrics.estimatedDuration}
        km={metrics.km}
        estimatedDistance={metrics.estimatedDistance}
        finalPace={finalPace(segments)}
        segments={segments}
        phases={phases}
        description={effectiveDescription(session)}
        noSteps={!planSession && phases.length === 0}
        warning={session.warning}
        detailHref={planSession?.id ? `/session/${planSession.id}` : workout ? `/workout/${workout.scheduled_workout_id}?date=${key}` : null}
        onMove={() => flow.openSheet("sposta")}
        error={flow.error}
      />
      <MoveSheet {...flow.sheet} />
    </>
  );
}

/** `giorno` / `giorno_saltato`: one planned day of Piano. */
export default function DayPage() {
  return (
    <PlanGate>
      <Suspense fallback={null}>
        <DayContent />
      </Suspense>
    </PlanGate>
  );
}
