"use client";

import { useEffect, useState } from "react";
import { capitalize, formatFullDate } from "@/lib/format";
import { markMoment, momentSeen } from "@/lib/moments";
import { useCacheOwner } from "@/lib/queries";
import { effectiveTitle } from "@/lib/sessionVisuals";
import type { TrainingSession } from "@/lib/types";
import { RunnerAnim, type RunnerKind } from "./RunnerAnim";

/** A short pause on something that really happened. It never blocks the screen, it is
 * shown once, and «Chiudi» removes it at once. */
export function Moment({ id, figure, title, text }: { id: string; figure: RunnerKind; title: string; text: string }) {
  const [open, setOpen] = useState(() => !momentSeen(id));
  useEffect(() => {
    if (open) markMoment(id);
  }, [id, open]);
  if (!open) return null;
  return (
    <aside className="moment" aria-label={title}>
      <RunnerAnim kind={figure} width={60} ground={false} />
      <div role="status">
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
      <button type="button" onClick={() => setOpen(false)} data-track="moment.close">
        Chiudi
      </button>
    </aside>
  );
}

/** Right after saving the only session of the calendar. */
export function FirstSessionMoment({ session, onlyOne }: { session: TrainingSession; onlyOne: boolean }) {
  const owner = useCacheOwner();
  const [justSaved] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("saved") === "1");
  if (!owner || !onlyOne || !justSaved) return null;
  return <Moment id={`first-session:${owner}`} figure="laces" title="La tua prima seduta è in calendario" text={`${effectiveTitle(session)}, ${capitalize(formatFullDate(session.date)).toLowerCase()}.`} />;
}
