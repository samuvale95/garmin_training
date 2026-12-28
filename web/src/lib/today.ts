"use client";

import { useSyncExternalStore } from "react";
import { toDateKey } from "./sessionVisuals";

/** The one "today" of the app: the device's calendar day as `YYYY-MM-DD`. Read it with
 * `useTodayKey()` where a screen shows it, so the screen follows midnight, and with
 * `currentDayKey()` inside an event handler or a plain function. */
export function currentDayKey(now = new Date()): string {
  return toDateKey(now);
}

/** To the next local midnight: 23 or 25 hours long when the clocks change. */
export function msUntilNextDay(now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
}

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function arm(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    notify();
    arm();
  }, msUntilNextDay() + 500);
}

/** A sleeping phone or a hidden tab does not keep timers: look again on the way back. */
function onWake(): void {
  if (document.visibilityState !== "visible") return;
  notify();
  arm();
}

/** Calls `onChange` when the day may have turned. */
export function subscribeDay(onChange: () => void): () => void {
  listeners.add(onChange);
  if (listeners.size === 1) {
    arm();
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("pageshow", onWake);
    window.addEventListener("focus", onWake);
  }
  return () => {
    listeners.delete(onChange);
    if (listeners.size > 0) return;
    if (timer) clearTimeout(timer);
    timer = null;
    document.removeEventListener("visibilitychange", onWake);
    window.removeEventListener("pageshow", onWake);
    window.removeEventListener("focus", onWake);
  };
}

const read = () => currentDayKey();

export function useTodayKey(): string {
  return useSyncExternalStore(subscribeDay, read, read);
}
