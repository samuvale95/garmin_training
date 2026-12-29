"use client";

import { useRef, useState, type ReactNode, type TouchEvent } from "react";
import { Stage } from "..";
import { tick } from "@/lib/haptics";
import { Icon } from "../Icon";
import s from "./oggi.module.css";

const THRESHOLD = 72;
const MAX = 110;

/** Pull down at the top of Oggi to ask Garmin again. The indicator follows the finger
 * (transform only); past the threshold it ticks once and refreshes on release. */
export function Pull({ onRefresh, children }: { onRefresh: () => Promise<unknown> | void; children: ReactNode }) {
  const [dist, setDist] = useState(0);
  const [busy, setBusy] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const armed = useRef(false);

  const onTouchStart = (e: TouchEvent) => {
    if (busy || window.scrollY > 1 || document.documentElement.scrollTop > 1) return;
    start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchMove = (e: TouchEvent) => {
    if (start.current == null) return;
    const dx = Math.abs(e.touches[0].clientX - start.current.x);
    // A sideways drag is reading a chart or the week, not asking for a refresh.
    if (!armed.current && dx > 6 && dx > Math.abs(e.touches[0].clientY - start.current.y)) {
      start.current = null;
      setDist(0);
      return;
    }
    const d = Math.min(MAX, Math.max(0, (e.touches[0].clientY - start.current.y) * 0.45));
    if (d >= THRESHOLD && !armed.current) {
      armed.current = true;
      tick(null);
    } else if (d < THRESHOLD) armed.current = false;
    setDist(d);
  };
  const onTouchEnd = async () => {
    if (start.current == null) return;
    start.current = null;
    const go = dist >= THRESHOLD;
    armed.current = false;
    setDist(0);
    if (!go) return;
    setBusy(true);
    try {
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={() => setDist(0)}>
      <div className={s.pull} aria-hidden="true" data-on={dist > 8 || busy || undefined} style={{ transform: `translate3d(0, ${busy ? 18 : dist * 0.5 - 24}px, 0) rotate(${dist * 3}deg)` }}>
        <Icon name="sync" size={20} />
      </div>
      {children}
    </div>
  );
}

export const ARRIVAL_STEPS = ["Scarico dall’orologio", "Leggo la corsa", "Confronto con il piano"] as const;

/** The arrival loader (mock-up sync): Stage with the run rig; the step is the real phase
 * of the refresh (cache cleared, activities re-read, analysis fetched). */
export function ArrivalStage({ step, done, kicker, onClose, inline = false }: { step: number; done: boolean; kicker: string; onClose: () => void; inline?: boolean }) {
  return (
    <Stage
      kicker={kicker}
      steps={ARRIVAL_STEPS}
      step={step}
      progress={null}
      rig="run"
      done={done}
      title={["Arriva", "la tua", "corsa"]}
      inline={inline}
      action={
        <button type="button" onClick={onClose} data-track="sync.see">
          Vedi
        </button>
      }
    />
  );
}
