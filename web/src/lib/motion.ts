"use client";

import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { usePassoStore } from "./store";

/** D6 motion tokens (mirrored as CSS custom properties in globals.css). Curves are the
 * animate-skill set; never hand-roll another. Arrays are for framer-motion `ease`. */
export const EASE = {
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  inOut: "cubic-bezier(0.77, 0, 0.175, 1)",
  drawer: "cubic-bezier(0.32, 0.72, 0, 1)",
} as const;
export const EASE_ARRAY = {
  out: [0.23, 1, 0.32, 1],
  inOut: [0.77, 0, 0.175, 1],
  drawer: [0.32, 0.72, 0, 1],
} as const satisfies Record<keyof typeof EASE, readonly [number, number, number, number]>;

/** D6 durations, in ms: press feedback, UI state change, tab cross-fade (100+/day, so
 * near-instant), screen push, sheet open/close, and list stagger step. */
export const DUR = {
  press: 140,
  ui: 200,
  tab: 150,
  screen: 280,
  sheet: 400,
  sheetExit: 260,
  stagger: 40,
} as const;

/** Drag-to-dismiss settle (sheets): interruptible, keeps gesture velocity. */
export const SPRING_DRAG = { type: "spring", duration: 0.5, bounce: 0.2 } as const;

/** Legacy v1 durations (MOTION.md §1.2), still imported by v1 screens. */
export const DURATIONS = {
  tap: 120,
  release: 180,
  element: 450,
  row: 600,
  screen: 700,
  bar: 900,
  landing: 1000,
  fill: 1300,
  stagger: 80,
} as const;

function subscribeToReducedMotion(callback: () => void): () => void {
  const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
  mql.addEventListener("change", callback);
  return () => mql.removeEventListener("change", callback);
}

function getReducedMotionSnapshot(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getReducedMotionServerSnapshot(): boolean {
  return false;
}

// useSyncExternalStore, not useState+useEffect: this reads a genuine external
// system (the media query) and reacting to it is exactly what the hook is for --
// it also sidesteps the "setState synchronously in an effect" pitfall a
// state+effect version would hit.
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeToReducedMotion, getReducedMotionSnapshot, getReducedMotionServerSnapshot);
}

/**
 * Combines system `prefers-reduced-motion`, the in-app "Meno movimento" toggle, and an
 * optional per-screen "still zone" override (screens 04/05/14) into one signal -- per
 * design.md decision #5, all three collapse to the same reduced-motion behavior.
 */
export function useMotionEnabled(stillZone = false): { reduced: boolean } {
  const systemReduced = usePrefersReducedMotion();
  const menoMovimento = usePassoStore((s) => s.prefs.menoMovimento);
  return { reduced: stillZone || systemReduced || menoMovimento };
}

/** CSS loops and sprite players share the same visibility gates. */
export function useVisibleMotion(ref: RefObject<HTMLElement | null>, reduced: boolean): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (reduced || !ref.current || typeof IntersectionObserver === "undefined") return;
    let intersecting = false;
    const update = () => setVisible(intersecting && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      update();
    });
    observer.observe(ref.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [ref, reduced]);

  return visible && !reduced;
}

export const LONG_WAIT_MS = 700;

/** Mount a delayed adornment only while its pending parent is still on screen. */
export function useWaitElapsed(delayMs = LONG_WAIT_MS): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setElapsed(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  return elapsed;
}

/**
 * Fluid entrance animation signal for page opens.
 * Returns true unless reduced motion is active, ensuring every page open and tab switch
 * cascades in with silky-smooth spring physics.
 */
export function useMountOnce(key?: string): boolean {
  void key;
  const { reduced } = useMotionEnabled();
  return !reduced;
}

export function staggerDelay(index: number, baseMs = 0, stepMs: number = DURATIONS.stagger): string {
  return `${baseMs + index * stepMs}ms`;
}
