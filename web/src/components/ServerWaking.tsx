"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Stage } from "@/components/v2";
import { wakeServer } from "@/lib/apiClient";
import s from "@/components/v2/global-states/states.module.css";

// Below this a wake-up is just a normal answer and showing anything would flicker.
const SHOW_AFTER_MS = 2_500;
export const SERVER_STEPS = ["Avvio la richiesta", "Attendo la risposta", "Servizio disponibile"] as const;

type Phase = "calling" | "waiting" | "hidden";

/** The loader for a server waking up (mock-up `server`). */
export function ServerWakingStage({ step, done, onDismiss, inline = false }: { step: number; done: boolean; onDismiss?: () => void; inline?: boolean }) {
  return (
    <Stage
      inline={inline}
      kicker="Un attimo"
      steps={SERVER_STEPS}
      step={step}
      progress={null}
      rig="idle"
      figureDelayMs={0}
      done={done}
      title={["Servizio", "disponibile"]}
      action={
        onDismiss && !done ? (
          <button type="button" className={s.stageLink} data-track="server-waking.dismiss" onClick={onDismiss}>
            Chiudi attesa
          </button>
        ) : undefined
      }
    />
  );
}

/** The home server may be asleep: the first request of a session pings /health. If it has
 * not answered within 2.5 s the full Stage shows (idle rig), with real steps: called,
 * still waiting, answered. Dismissing the overlay reveals the current screen.
 * The screen owns any fetch errors and retry. */
export function ServerWaking() {
  const pathname = usePathname();
  const isDevRoute = pathname.startsWith("/dev/");
  const [phase, setPhase] = useState<Phase>("calling");

  useEffect(() => {
    if (isDevRoute) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setPhase((p) => (p === "calling" ? "waiting" : p));
    }, SHOW_AFTER_MS);
    void wakeServer().then(() => {
      window.clearTimeout(timer);
      if (active) setPhase("hidden");
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isDevRoute]);

  if (phase !== "waiting" || isDevRoute) return null;
  return <ServerWakingStage step={1} done={false} onDismiss={() => setPhase("hidden")} />;
}
