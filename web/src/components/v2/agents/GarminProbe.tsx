"use client";

import { useState } from "react";
import { Button, Card } from "@/components/v2";
import { apiGet } from "@/lib/apiClient";
import s from "./agents.module.css";

interface SportType { sportTypeId?: number; sportTypeKey?: string }
interface ProbeResult {
  types?: { workoutSportTypes?: SportType[] } & Record<string, unknown>;
  types_error?: string;
  saved_workout_sports?: { sportType: SportType; count: number }[];
  saved_workouts_error?: string;
}

/** Admin only. Reads, without creating anything, the sport codes Garmin uses for
 * workouts on this account. The full answer also goes to the server log. */
export function GarminProbe() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (state === "busy") return;
    setState("busy");
    setError(null);
    try {
      setResult(await apiGet<ProbeResult>("/garmin/probe/workout-types"));
      setState("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore sconosciuto");
      setState("error");
    }
  }

  const sports = result?.types?.workoutSportTypes ?? [];
  return (
    <Card>
      <h2 className={s.title}>Sport degli allenamenti su Garmin</h2>
      <p className={s.sub}>Legge i codici che Garmin usa per ogni sport. Non crea e non modifica niente.</p>
      <div className={s.noteBtn}>
        <Button variant="secondary" busy={state === "busy"} busyLabel="Leggo da Garmin…" onClick={run} data-track="settings.garmin-probe">
          {state === "done" ? "Leggi di nuovo" : "Leggi da Garmin"}
        </Button>
      </div>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      {result && (
        <div className={s.probeOut}>
          {result.types_error && <p role="alert">Tipi: {result.types_error}</p>}
          {sports.length > 0 && <p>Tipi di allenamento: {sports.map((x) => `${x.sportTypeKey} (${x.sportTypeId})`).join(", ")}</p>}
          {result.saved_workout_sports && (
            <p>Nei tuoi allenamenti salvati: {result.saved_workout_sports.map((x) => `${x.sportType.sportTypeKey} (${x.sportType.sportTypeId}) ×${x.count}`).join(", ") || "nessuno"}</p>
          )}
          <p>Il risultato completo è nei log del server: posso leggerlo da lì.</p>
        </div>
      )}
    </Card>
  );
}
