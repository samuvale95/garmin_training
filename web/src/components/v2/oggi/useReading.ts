"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chartIntroSeen, markChartIntroSeen } from "@/lib/chartIntro";
import { tick } from "@/lib/haptics";
import { useMotionEnabled } from "@/lib/motion";

const INTRO_DELAY = 600;
const INTRO_MS = 1200;

/** Dove si sta leggendo il grafico (0..1) e quale elemento c'è lì. Alla primissima
 * apertura su questo dispositivo il grafico si percorre da solo una volta; qualsiasi
 * gesto lo interrompe. `enabled` è falso quando il grafico non c'è. */
export function useReading(indexAt: (fraction: number) => number, centreOf: (index: number) => number, enabled = true) {
  const { reduced } = useMotionEnabled();
  const [read, setRead] = useState<number | null>(null);
  const [intro, setIntro] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  const frame = useRef(0);
  const timer = useRef(0);

  const stopIntro = useCallback(() => {
    window.clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    setIntro(null);
  }, []);

  useEffect(() => {
    if (!enabled || reduced || chartIntroSeen()) return;
    timer.current = window.setTimeout(() => {
      let start: number | null = null;
      const step = (now: number) => {
        if (start == null) {
          start = now;
          markChartIntroSeen();
        }
        const t = (now - start) / INTRO_MS;
        if (t >= 1) return setIntro(null);
        setIntro(t);
        frame.current = requestAnimationFrame(step);
      };
      frame.current = requestAnimationFrame(step);
    }, INTRO_DELAY);
    return stopIntro;
  }, [enabled, reduced, stopIntro]);

  const set = (fraction: number | null) => {
    if (fraction != null) markChartIntroSeen();
    stopIntro();
    setRead(fraction);
    const index = fraction == null ? null : indexAt(fraction);
    // Prima del primo tocco il browser rifiuta la vibrazione e lo scrive in console.
    if (index != null && index !== last.current && navigator.userActivation?.hasBeenActive !== false) tick(null);
    last.current = index;
  };

  const position = enabled ? (read ?? intro) : null;
  return {
    position,
    index: position == null ? null : indexAt(position),
    /** La lettura fatta da chi usa (non quella automatica). */
    userIndex: read == null ? null : indexAt(read),
    onRead: (fraction: number) => set(fraction),
    onClear: () => set(null),
    onIndex: (index: number | null) => set(index == null ? null : centreOf(index)),
  };
}
