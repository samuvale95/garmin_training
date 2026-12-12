"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ScreenHeader, Skeleton } from "@/components/v2";
import { useCalendarAccess } from "@/lib/guards";
import { useGoalFit, useGoalFitNarrative, useGoalPrediction, useGoalPredictionNarrative, usePlanQuery, useRaceGoal, useSetRaceGoal } from "@/lib/queries";
import { useGoalSessions } from "@/lib/goalSessions";
import { toDateKey } from "@/lib/sessionVisuals";
import type { RaceGoal } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { FitBlock } from "./FitBlock";
import { GoalSummary, RaceForm } from "./LegacyParts";
import { PredictionCard } from "./PredictionCard";
import s from "./goal.module.css";

/** `H:MM:SS` / `MM:SS` typed by a person, as seconds. `null` for anything else --
 * including a bare number, which is ambiguous by a factor of sixty. */
function parseTargetTime(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(":");
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\d+$/.test(p))) return null;
  const values = parts.map(Number);
  if (values.slice(1).some((v) => v > 59)) return null;
  return values.length === 2 ? values[0] * 60 + values[1] : values[0] * 3600 + values[1] * 60 + values[2];
}

/** Set, change or clear the race the plan is written for (plan / live-calendar mode). */
export function LegacyRace() {
  const router = useRouter();
  const { data: plan, isHydrated } = usePlanQuery();
  const setRaceGoal = useSetRaceGoal();

  // Live Garmin-calendar mode has no plan to hold a goal, so it gets its own storage.
  const access = useCalendarAccess();
  const liveMode = !plan && access.garminConnected;
  const hasTrainingContext = !!plan || access.garminConnected;
  const stillDeciding = !isHydrated || (!plan && !access.ready);
  const { goal } = useRaceGoal(plan ?? null, isHydrated && (!!plan || access.ready));

  const todayKey = toDateKey(new Date());
  const { sessions, workoutsQuery } = useGoalSessions({ plan, goal, todayKey, liveMode });
  useScreenReady(isHydrated && !(liveMode && workoutsQuery.isPending));
  const upcomingSessions = sessions.filter((x) => x.date >= todayKey).length;

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [raceDate, setRaceDate] = useState("");
  const [distanceKm, setDistanceKm] = useState("");
  const [targetTime, setTargetTime] = useState("");
  const [error, setError] = useState<string | null>(null);

  const fitQuery = useGoalFit(sessions, goal, !!goal && !editing);
  const fitNarrative = useGoalFitNarrative(sessions, goal, !!goal && !editing && !!fitQuery.data);
  const predictionQuery = useGoalPrediction(sessions, goal, !!goal && !editing);
  const predictionNarrative = useGoalPredictionNarrative(sessions, goal, !!goal && !editing && !!predictionQuery.data);

  function startEdit() {
    // Goals are created and changed in Piano → Obiettivi: the old in-place form saved
    // through `PUT /goal`, which the server refuses.
    router.push("/week/goals?from=%2Fsettings%2Fgoal");
  }

  function save() {
    if (!raceDate) return setError("Serve la data della gara.");
    const km = Number(distanceKm.replace(",", "."));
    if (!Number.isFinite(km) || km <= 0) return setError("Serve una distanza in chilometri.");
    const seconds = targetTime.trim() ? parseTargetTime(targetTime) : null;
    if (targetTime.trim() && seconds == null) return setError("Il tempo obiettivo va scritto come 3:15:00 o 42:30.");
    const next: RaceGoal = { race_date: raceDate, distance_km: km, name: name.trim() || null, target_time_seconds: seconds };
    setRaceGoal(next);
    setEditing(false);
  }

  function clearGoal() {
    setRaceGoal(null);
    setEditing(false);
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
          <p className={s.sub}>La gara si legge contro sedute che esistono già: importa un piano, o collega Garmin e torna qui.</p>
          <div className={s.actions}>
            <Button onClick={() => router.push("/import")} data-track="settings.goal.router-push">
              Importa un piano
            </Button>
          </div>
        </Card>
      ) : editing ? (
        <RaceForm
          name={name}
          setName={setName}
          raceDate={raceDate}
          setRaceDate={setRaceDate}
          distanceKm={distanceKm}
          setDistanceKm={setDistanceKm}
          targetTime={targetTime}
          setTargetTime={setTargetTime}
          error={error}
          onSave={save}
          onCancel={() => setEditing(false)}
          onClear={goal ? clearGoal : undefined}
        />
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

      {plan && (
        <p className={s.padNote}>
          Puoi anche scriverla nel file, come blocco <span className={s.mono}>goal:</span> sopra <span className={s.mono}>sessions:</span> — e quello che imposti qui torna nel file quando lo scarichi.
        </p>
      )}
    </div>
  );
}
