"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Sheet } from "@/components/v2";
import { formatFullDate } from "@/lib/format";
import type { ConfirmGarmin } from "@/lib/garminMutation";
import type { ExternalWorkout } from "@/lib/types";

type Action = "delete" | "move";
type Request = { action: Action; workouts: ExternalWorkout[]; resolve: (confirmed: boolean) => void };

const Context = createContext<(action: Action, workouts: ExternalWorkout[]) => Promise<boolean>>(async () => false);

export function useGarminConfirmation(action: Action): ConfirmGarmin {
  const confirm = useContext(Context);
  return (workouts) => confirm(action, workouts);
}

export function GarminConfirmation({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const pending = useRef<Request | null>(null);
  const confirm = useCallback((action: Action, workouts: ExternalWorkout[]) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      pending.current = { action, workouts, resolve };
      setRequest(pending.current);
    });
  }, []);

  useEffect(() => () => {
    pending.current?.resolve(false);
    pending.current = null;
  }, []);

  function finish(confirmed: boolean) {
    const current = pending.current;
    pending.current = null;
    setRequest(null);
    current?.resolve(confirmed);
  }

  return (
    <Context.Provider value={confirm}>
      {children}
      <Sheet
        open={request !== null}
        track="garmin.external-confirmation"
        title={request?.action === "delete" ? "Eliminare da Garmin?" : "Spostare su Garmin?"}
        onClose={() => finish(false)}
        footer={
          <>
            <Button onClick={() => finish(true)}>{request?.action === "delete" ? "Conferma eliminazione" : "Conferma spostamento"}</Button>
            <Button variant="ghost" onClick={() => finish(false)}>Annulla</Button>
          </>
        }
      >
        <ul>
          {request?.workouts.map((workout, index) => (
            <li key={`${workout.workout_id}:${index}`}>
              <strong>{workout.title}</strong> · {formatFullDate(workout.date)}
              <div>{workout.external === false ? "È una seduta del tuo piano di Passo" : "Non è stato creato da Passo"}</div>
              {workout.passo_session_id && (
                <div>{request.action === "delete" ? "La seduta collegata viene tolta anche dal piano di Passo." : "La seduta collegata si sposta anche nel piano di Passo."}</div>
              )}
            </li>
          ))}
        </ul>
      </Sheet>
    </Context.Provider>
  );
}
