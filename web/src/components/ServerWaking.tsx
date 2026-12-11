"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Stage } from "@/components/v2";
import { wakeServer } from "@/lib/apiClient";
import s from "@/components/v2/global-states/states.module.css";

// Below this a wake-up is just a normal answer and showing anything would flicker.
const SHOW_AFTER_MS = 2_500;
// How long the outro stays once the server answers.
const OUTRO_MS = 1_400;

export const SERVER_STEPS = ["Lo chiamo", "Si stiracchia", "Pronto"] as const;

type Phase = "calling" | "waiting" | "ready" | "hidden";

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
      done={done}
      title={["Sveglio", "il", "server"]}
      tag="Ci vuole qualche secondo."
      action={
        onDismiss && !done ? (
          <button type="button" className={s.stageLink} data-track="server-waking.dismiss" onClick={onDismiss}>
            Usa i dati salvati
          </button>
        ) : undefined
      }
    />
  );
}

/** The home server may be asleep: the first request of a session pings /health. If it has
 * not answered within 2.5 s the full Stage shows (idle rig), with real steps: called,
 * still waiting, answered. Data saved on the phone stays one tap away ("Usa i dati
 * salvati"). A failed wake hides the loader: each screen then shows its own error. */
export function ServerWaking() {
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>("calling");

  useEffect(() => {
    let answered = false;
    const timer = window.setTimeout(() => {
      if (!answered) setPhase((p) => (p === "calling" ? "waiting" : p));
    }, SHOW_AFTER_MS);
    void wakeServer().then((ok) => {
      answered = true;
      window.clearTimeout(timer);
      setPhase((p) => (p === "waiting" && ok ? "ready" : "hidden"));
    });
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (phase !== "ready") return;
    const t = window.setTimeout(() => setPhase("hidden"), OUTRO_MS);
    return () => window.clearTimeout(t);
  }, [phase]);

  if (phase === "calling" || phase === "hidden" || pathname.startsWith("/dev/")) return null;
  return <ServerWakingStage step={phase === "ready" ? 2 : 1} done={phase === "ready"} onDismiss={() => setPhase("hidden")} />;
}
