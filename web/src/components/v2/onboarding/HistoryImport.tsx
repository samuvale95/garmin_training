"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Stage } from "@/components/v2";
import { apiGet, apiPost } from "@/lib/apiClient";
import { useAthleteLevel, useGarminStatus } from "@/lib/queries";
import { shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import type { StoredActivity } from "@/lib/types";
import s from "./onboarding.module.css";

const WINDOW_DAYS = 84; // 12 weeks, as the mock-up says
const POLL_MS = 4_000;
/** Polls with the same count before the reading is taken as settled. */
const STABLE_POLLS = 2;

export const IMPORT_STEPS = ["Accesso all'orologio", "Corse delle ultime 12 settimane", "Calcolo il tuo livello"] as const;

export interface ImportStageViewProps {
  step: number;
  /** Runs read so far (real count), null before the first answer. */
  runs: number | null;
  done: boolean;
  onContinue: () => void;
  inline?: boolean;
}

/** Mock-up `import` ("Leggo le tue corse"): the Stage with the run rig. There is no
 * progress endpoint for the history sync, so no percentage is shown; the step label
 * carries the real count of runs read so far. */
export function ImportStageView({ step, runs, done, onContinue, inline }: ImportStageViewProps) {
  const steps = IMPORT_STEPS.map((label, i) => (i === 1 && runs != null && runs > 0 ? `${label}: ${runs} ${runs === 1 ? "corsa letta" : "corse lette"}` : label));
  return (
    <Stage
      inline={inline}
      kicker="Collego l'orologio"
      steps={steps}
      step={step}
      progress={null}
      rig="run"
      done={done}
      title={["Leggo", "le tue", "corse"]}
      tag="Continuo io anche se vai avanti."
      action={
        <button type="button" className={s.stageLink} data-track="onboarding.import.continue" onClick={onContinue}>
          {done ? "Avanti" : "Continua"}
        </button>
      }
    />
  );
}

/** Starts the history sync (POST /history/sync) and follows it through what can be
 * measured: the watch connection, the runs stored for the last 12 weeks (polled), then
 * the athlete level computed from them. The sync itself runs on the server and may take
 * long on a first backfill: "Continua" never waits for it. */
export function HistoryImport({ onContinue }: { onContinue: () => void }) {
  const status = useGarminStatus();
  const end = toDateKey(new Date());
  const start = shiftDateKey(end, -WINDOW_DAYS);
  const requested = useRef(false);
  const [settled, setSettled] = useState(false);
  const history = useRef<number[]>([]);

  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    apiPost("/history/sync").catch(() => {});
  }, []);

  const connected = status.data?.connected ?? false;
  const activities = useQuery({
    queryKey: ["onboarding", "import-runs", start, end],
    queryFn: ({ signal }) => apiGet<{ activities: StoredActivity[] }>("/activities", { start, end }, signal),
    enabled: connected,
    refetchInterval: settled ? false : POLL_MS,
    staleTime: 0,
  });
  const runs = activities.data ? activities.data.activities.filter((a) => a.family === "run").length : null;

  useEffect(() => {
    if (runs == null || settled) return;
    history.current = [...history.current, runs].slice(-STABLE_POLLS);
    if (runs > 0 && history.current.length === STABLE_POLLS && history.current.every((n) => n === runs)) setSettled(true);
  }, [runs, activities.dataUpdatedAt, settled]);

  const level = useAthleteLevel();
  const levelReady = settled && level.isSuccess;
  const step = !connected ? 0 : !settled ? 1 : 2;

  useEffect(() => {
    if (!levelReady) return;
    const t = window.setTimeout(onContinue, 1_800);
    return () => window.clearTimeout(t);
  }, [levelReady, onContinue]);

  return <ImportStageView step={step} runs={runs} done={levelReady} onContinue={onContinue} />;
}
