"use client";

import { Suspense, useCallback, useState } from "react";
import { describeError } from "@/lib/errorText";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, EmptyState } from "@/components/v2";
import { PianoView, type DayItem, type WeekDay } from "@/components/v2/piano/WeekScreen";
import { PlanGate } from "@/components/v2/piano/PlanGate";
import { glyphKind, planWeekLabel, sessionShortValue, formatKm, weekRangeLabel, weekdayShort } from "@/components/v2/piano/sessionInfo";
import { matchPlannedActivities } from "@/components/OffPlanCard";
import { liveMatchSlot } from "@/lib/plannedActivities";
import { runningKm } from "@/lib/weekKm";
import { ManualActivityModal } from "@/components/ManualActivityModal";
import pianoStyles from "@/components/v2/piano/piano.module.css";
import { useCalendarAccess } from "@/lib/guards";
import { useDisplayUnits } from "@/lib/settings";
import { useMoveSession } from "@/lib/moveWarnings";
import { formatShortDate } from "@/lib/format";
import { manualActivityHref } from "@/lib/manualActivity";
import {
  useActivities,
  useIsRewritten,
  usePrefetchWeeks,
  useRescheduleWorkout,
  useStoredActivities,
  useStravaActivityMatches,
  useStravaStatus,
  useWeekWorkouts,
} from "@/lib/queries";
import { effectiveTitle, sessionDistanceKm, toDateKey, weekBounds, weekOffsetFromToday, type DisplaySession } from "@/lib/sessionVisuals";
import type { ScheduledWorkout, TrainingSession } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { useTodayKey } from "@/lib/today";

interface Card {
  id: string;
  session: DisplaySession;
  planId?: string;
  workout?: ScheduledWorkout;
}

function WeekContent() {
  const access = useCalendarAccess({ redirectWhenEmpty: false });
  const params = useSearchParams();
  const router = useRouter();
  const focusDate = params.get("date");
  const rawOffset = focusDate ? weekOffsetFromToday(focusDate) : 0;
  const offset = Number.isFinite(rawOffset) ? rawOffset : 0;
  const [direction, setDirection] = useState(0);
  const [manualOpen, setManualOpen] = useState(false);
  const units = useDisplayUnits();
  const liveMode = !access.plan && access.garminConnected;
  const todayKey = useTodayKey();

  const reference = new Date();
  reference.setDate(reference.getDate() + offset * 7);
  const { start, end } = weekBounds(reference);
  const startKey = toDateKey(start);
  const endKey = toDateKey(end);
  const workoutsQuery = useWeekWorkouts(reference, liveMode);
  const showProgress = !liveMode && access.garminConnected;
  useActivities(startKey, endKey, showProgress);
  const stored = useStoredActivities(startKey, endKey, access.ready);
  usePrefetchWeeks(
    [-1, 1].map((step) => {
      const d = new Date(reference);
      d.setDate(d.getDate() + step * 7);
      return d;
    }),
    { workouts: liveMode, activities: showProgress }
  );

  const planSessions: TrainingSession[] = access.plan
    ? access.plan.sessions.filter((x) => x.date >= startKey && x.date <= endKey)
    : (workoutsQuery.data?.workouts ?? []).map((w) => ({ date: w.date, sport: w.sport as TrainingSession["sport"], title: w.title, description: null, steps: [] }));
  const strava = useStravaStatus();
  const matches = useStravaActivityMatches(planSessions, !!strava.data?.connected && planSessions.length > 0);
  const { move: moveSession, busy: moveBusy } = useMoveSession();
  const reschedule = useRescheduleWorkout();
  const { rewriting, until, isRewritten } = useIsRewritten();

  useScreenReady(access.ready && !(liveMode && workoutsQuery.isPending), "/week");

  const pageWeek = useCallback(
    (delta: number) => {
      setDirection(delta);
      const d = new Date();
      d.setDate(d.getDate() + (offset + delta) * 7);
      router.replace(`/week?date=${toDateKey(weekBounds(d).start)}`, { scroll: false });
    },
    [offset, router]
  );

  const range = weekRangeLabel(startKey, endKey);
  const busy = moveBusy || reschedule.isPending;

  const noPlan = access.ready && !access.plan && !access.garminConnected && stored.isSuccess && stored.data.activities.length === 0 && !focusDate;
  const loading = !access.ready || (liveMode && workoutsQuery.isPending);
  const cardsByDay = new Map<string, Card[]>();
  const days: WeekDay[] = [];
  let kmPlanned = 0;
  let kmDone = 0;
  let sessionsDone = 0;
  let sessionsTotal = 0;

  if (!loading) {
    for (let i = 0; i < 7; i++) {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      const key = toDateKey(date);
      const cards: Card[] = access.plan
        ? access.plan.sessions.filter((x) => x.date === key && x.id).map((x) => ({ id: `plan:${x.id}`, session: x, planId: x.id }))
        : (workoutsQuery.data?.workouts ?? []).filter((w) => w.date === key).map((w) => ({ id: `garmin:${w.scheduled_workout_id}`, session: w, workout: w }));
      cardsByDay.set(key, cards);
      const recorded = (stored.data?.activities ?? []).filter((a) => a.day === key);
      const slots = cards.map((c) => c.session);
      const { done, offPlan } = matchPlannedActivities(recorded, slots);
      const match = matches.data?.matches[key];
      const live = liveMatchSlot(recorded, slots, done, match);
      const items: DayItem[] = cards.map((card, j) => {
        const isDone = Boolean(done[j]) || j === live;
        const past = key < todayKey;
        const status = isDone ? "fatta" : past ? "saltata" : key === todayKey ? "oggi" : "futura";
        kmPlanned += runningKm(card.session.sport, sessionDistanceKm(card.session));
        sessionsTotal += 1;
        if (isDone) {
          sessionsDone += 1;
          kmDone += runningKm(card.session.sport, done[j]?.distance_km ?? (j === live ? match?.distance_km ?? 0 : 0));
        }
        const detailHref = `/week/${key}${card.planId ? `?s=${encodeURIComponent(card.planId)}` : card.workout ? `?w=${card.workout.scheduled_workout_id}` : ""}`;
        const href =
          status === "fatta"
            ? card.planId
              ? `/session/${card.planId}`
              : card.workout
                ? `/workout/${card.workout.scheduled_workout_id}?date=${key}`
                : null
            : detailHref;
        return {
          id: card.id,
          title: effectiveTitle(card.session),
          glyph: glyphKind(card.session),
          status,
          value: sessionShortValue(card.session, units),
          href,
          // Past missed sessions can be moved forward too; done ones and days being
          // rewritten by a generation hold still.
          draggable: !isDone && !isRewritten(key) && !busy,
        };
      });
      for (const a of offPlan) {
        items.push({
          id: `off:${a.activity_id}`,
          title: a.title || a.label,
          glyph: a.family === "run" ? "lento" : a.family === "ride" ? "bici" : a.family === "strength" || a.family === "calisthenics" ? "forza" : a.family === "walk" || a.family === "hike" ? "recupero" : "lento",
          status: "fuori",
          value: `Fuori piano${a.distance_km ? `, ${formatKm(a.distance_km, units)} ${units}` : `, ${Math.round(a.minutes)}′`}`,
          href: a.source === "manual" ? manualActivityHref(a) : null,
          draggable: false,
        });
      }
      days.push({ key, weekday: weekdayShort(key), day: date.getDate(), isToday: key === todayKey, items });
    }
  }

  function onMove(itemId: string, from: string, to: string) {
    const card = cardsByDay.get(from)?.find((c) => c.id === itemId);
    if (!card || busy) return;
    if (card.planId) moveSession(card.planId, from, to);
    else if (card.workout) reschedule.mutate({ workout: card.workout, newDate: to });
  }

  const planLabel = access.plan ? planWeekLabel(access.plan.sessions, startKey) : null;
  const sub = planLabel ?? (liveMode ? "Calendario dell'orologio" : offset === 0 ? "Questa settimana" : String(start.getFullYear()));
  const hint = busy
    ? "Sposto la seduta…"
    : rewriting
      ? `Sto riscrivendo i giorni fino al ${formatShortDate(until)}: potrai spostarli appena ho finito.`
      : sessionsTotal > 0
        ? "Tieni premuta una seduta per cambiarle giorno."
        : null;

  return (
    <>
      <PianoView
        sub={noPlan ? "Nessun piano" : sub}
        range={range}
        kmDone={kmDone}
        kmPlanned={kmPlanned}
        sessionsDone={sessionsDone}
        sessionsTotal={sessionsTotal}
        days={loading ? null : days}
        direction={direction}
        pageKey={startKey}
        onPrev={() => pageWeek(-1)}
        onNext={() => pageWeek(1)}
        onToday={
          offset !== 0
            ? () => {
                setDirection(offset > 0 ? -1 : 1);
                router.replace("/week", { scroll: false });
              }
            : undefined
        }
        onMove={onMove}
        canDrop={(from, to) => to >= todayKey && !isRewritten(to) && !isRewritten(from)}
        hint={hint}
        error={reschedule.isError ? describeError(reschedule.error, "Non sono riuscito a spostare l’allenamento su Garmin.").message : null}
        empty={noPlan ? (
          <EmptyState
            art="vuoto"
            title="Ancora nessun piano"
            body="Chiedi all'AI, carica un file o scrivilo a mano. L'orologio non serve."
            action={
              <div className={pianoStyles.col8}>
                <Button href="/week/programs/new" data-track="week.empty-new">Aggiungi allenamento</Button>
                <Button variant="ghost" onClick={() => setManualOpen(true)} data-track="week.manual-activity">Segna un’attività senza orologio</Button>
              </div>
            }
          />
        ) : undefined}
        footer={
          <div className={`${pianoStyles.pad} ${pianoStyles.col8}`}>
            <Button icon="plus" href="/week/programs/new" data-track="week.add">
              Aggiungi allenamento
            </Button>
            <Button variant="ghost" onClick={() => setManualOpen(true)} data-track="week.manual-activity">
              Segna un&apos;attività senza orologio
            </Button>
          </div>
        }
      />
      <ManualActivityModal
        isOpen={manualOpen}
        onClose={() => setManualOpen(false)}
        onSaved={({ day }) => { if (day < startKey || day > endKey) router.replace(`/week?date=${day}`, { scroll: false }); }}
      />
    </>
  );
}

/** Piano tab (`/week`): week header with km ring, navigation, one row per day. */
export function WeekView() {
  return (
    <PlanGate route="/week">
      <Suspense fallback={<WeekFallback />}>
        <WeekContent />
      </Suspense>
    </PlanGate>
  );
}

function WeekFallback() {
  const { start, end } = weekBounds(new Date());
  return (
    <PianoView
      sub="Questa settimana"
      range={weekRangeLabel(toDateKey(start), toDateKey(end))}
      kmDone={0}
      kmPlanned={0}
      sessionsDone={0}
      sessionsTotal={0}
      days={null}
      direction={0}
      pageKey="fallback"
      onPrev={() => {}}
      onNext={() => {}}
    />
  );
}
