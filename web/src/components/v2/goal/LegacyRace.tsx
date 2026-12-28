"use client";

import { useRouter } from "next/navigation";
import { Button, Card, ScreenHeader, Skeleton } from "@/components/v2";
import { useCalendarAccess } from "@/lib/guards";
import { useGoalFit, useGoalFitNarrative, useGoalPrediction, useGoalPredictionNarrative, usePlanQuery, useRaceGoal } from "@/lib/queries";
import { useGoalSessions } from "@/lib/goalSessions";
import { useScreenReady } from "@/lib/useScreenReady";
import { FitBlock } from "./FitBlock";
import { GoalSummary } from "./LegacyParts";
import { PlanGate } from "@/components/v2/piano/PlanGate";
import { PredictionCard } from "./PredictionCard";
import s from "./goal.module.css";
import { useTodayKey } from "@/lib/today";

/** The race the plan is written for (plan / live-calendar mode). Changes happen in
 * Piano → Obiettivi. */
export function LegacyRace() {
  return (
    <PlanGate>
      <LegacyRaceContent />
    </PlanGate>
  );
}

function LegacyRaceContent() {
  const router = useRouter();
  const { data: plan, isHydrated } = usePlanQuery();

  // Live Garmin-calendar mode has no plan to hold a goal, so it gets its own storage.
  const access = useCalendarAccess({ redirectWhenEmpty: false });
  const liveMode = !plan && access.garminConnected;
  const hasTrainingContext = !!plan || access.garminConnected;
  const stillDeciding = !isHydrated || (!plan && !access.ready);
  const { goal } = useRaceGoal(plan ?? null, isHydrated && (!!plan || access.ready));

  const todayKey = useTodayKey();
  const { sessions, workoutsQuery } = useGoalSessions({ plan, goal, todayKey, liveMode });
  useScreenReady(isHydrated && !(liveMode && workoutsQuery.isPending));
  const upcomingSessions = sessions.filter((x) => x.date >= todayKey).length;

  const fitQuery = useGoalFit(sessions, goal, !!goal);
  const fitNarrative = useGoalFitNarrative(sessions, goal, !!goal && !!fitQuery.data);
  const predictionQuery = useGoalPrediction(sessions, goal, !!goal);
  const predictionNarrative = useGoalPredictionNarrative(sessions, goal, !!goal && !!predictionQuery.data);

  function startEdit() {
    router.push("/week/goals?from=%2Fsettings%2Fgoal");
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Obiettivo" back="/week/goals" />

      {stillDeciding ? (
        <Card>
          <Skeleton width="50%" height={18} />
          <Skeleton height={80} radius={14} style={{ marginTop: 12 }} />
        </Card>
      ) : !hasTrainingContext ? (
        <Card>
          <h2 className={s.title}>Prima serve un allenamento</h2>
          <p className={s.sub}>La gara si confronta con le sedute che hai in calendario. Aggiungine una e torna qui.</p>
          <div className={s.actions}>
            <Button href="/week/programs/new" data-track="settings.goal.add">
              Aggiungi allenamento
            </Button>
          </div>
        </Card>
      ) : goal ? (
        <>
          <GoalSummary goal={goal} onEdit={startEdit} />
          {predictionQuery.data && <PredictionCard prediction={predictionQuery.data} narrative={predictionNarrative.data?.text} />}
          {fitQuery.data ? (
            <>
              <h2 className={`t-lbl ${s.lbl}`}>Il piano che hai già</h2>
              <FitBlock fit={fitQuery.data} narrative={fitNarrative.data?.text} />
            </>
          ) : fitQuery.isLoading ? (
            <p className={s.padNote}>Sto rileggendo il piano…</p>
          ) : null}
        </>
      ) : (
        <Card>
          <h2 className={s.title}>{plan ? "Nessuna gara nel piano" : "Nessuna gara impostata"}</h2>
          <p className={s.sub}>
            Si allena meglio sapendo per cosa. Dimmi che gara stai preparando e quando: serve a capire in che punto della preparazione sei, e cosa proporti quando una giornata storta consiglia di cambiare la seduta.
          </p>
          {upcomingSessions > 0 && (
            <p className={s.sub}>
              Le <span className={s.mono}>{upcomingSessions}</span> sedute che hai già in calendario restano dove sono: le rileggo per dirti se ti portano lì.
            </p>
          )}
          <div className={s.actions}>
            <Button onClick={startEdit} data-track="settings.goal.startedit">
              Aggiungi la gara
            </Button>
          </div>
        </Card>
      )}

    </div>
  );
}
