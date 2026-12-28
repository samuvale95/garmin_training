"use client";

import { useCallback, useEffect, useState, type SetStateAction } from "react";

/** A form that survives the end of the session: what has been typed is kept in this tab
 * and comes back after signing in again. Leaving the form any other way drops it, as
 * before. Never use it for passwords or tokens. */

const PREFIX = "passo-form:";

/** Set by `useSession`, before the screens of a lost session are taken down. */
let sessionLost = false;

export function markSessionLost(lost: boolean): void {
  sessionLost = lost;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Three-way merge, field by field: what the user changed since `base` stays, everything
 * else follows `next`. */
export function mergeForm<T>(base: T, value: T, next: T): T {
  if (isRecord(base) && isRecord(value) && isRecord(next)) {
    return Object.fromEntries(
      Object.keys(next).map((key) => [key, !(key in value) || same(value[key], base[key]) ? next[key] : value[key]]),
    ) as T;
  }
  return same(value, base) ? next : value;
}

interface Stored<T> {
  base: T;
  value: T;
}

function read<T>(key: string): Stored<T> | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? "null") as Stored<T> | null;
    return stored && "base" in stored && "value" in stored ? stored : null;
  } catch {
    return null;
  }
}

/** Whether there is something to come back to, e.g. to reopen a panel. */
export function hasStoredForm(name: string): boolean {
  return typeof window !== "undefined" && read(PREFIX + name) !== null;
}

/** `initial` is what the server says now (JSON values only). When it changes under the
 * form (a refetch, a conflict) the fields the user has not touched take the new values. */
export function useStoredForm<T>(name: string, initial: T) {
  const key = PREFIX + name;
  const [state, setState] = useState<Stored<T>>(() => {
    const stored = typeof window === "undefined" ? null : read<T>(key);
    return { base: initial, value: stored ? mergeForm(stored.base, stored.value, initial) : initial };
  });
  if (!same(state.base, initial)) setState({ base: initial, value: mergeForm(state.base, state.value, initial) });

  // Declared before the writer: React's development double mount then writes it back.
  useEffect(
    () => () => {
      if (sessionLost) return;
      try {
        sessionStorage.removeItem(key);
      } catch {
        // Storage blocked: nothing was kept.
      }
    },
    [key],
  );
  useEffect(() => {
    try {
      if (same(state.value, state.base)) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(state));
    } catch {
      // Storage full or blocked: the form works without the copy.
    }
  }, [key, state]);

  const setValue = useCallback((next: SetStateAction<T>) => {
    setState((current) => ({
      base: current.base,
      value: typeof next === "function" ? (next as (value: T) => T)(current.value) : next,
    }));
  }, []);
  const set = useCallback(<K extends keyof T>(field: K, next: T[K]) => {
    setState((current) => ({ base: current.base, value: { ...current.value, [field]: next } }));
  }, []);
  /** After a save: show what the server says and keep nothing. */
  const reset = useCallback(() => setState((current) => ({ base: current.base, value: current.base })), []);

  return { value: state.value, setValue, set, reset };
}
