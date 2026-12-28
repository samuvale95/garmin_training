"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { preserveLegacyPlan } from "./storageKeys";
import type { SessionSlot, SyncItemResult } from "./types";

export interface Prefs {
  avvisamiSeIlCorpoNonRegge: boolean;
  menoMovimento: boolean;
}

export interface WriteJobHistoryEntry {
  jobId: string;
  finishedAt: string;
  total: number;
  succeeded: number;
  failed: number;
  items: SyncItemResult[];
  /** Wall-clock time the write took, client-measured (the backend doesn't track job
   * timing) -- null when the start time wasn't captured (e.g. page reload mid-job). */
  durationMs: number | null;
}

interface PassoStore {
  prefs: Prefs;
  writeJobHistory: WriteJobHistoryEntry[];
  /** A weight typed in by the user, device-local (see handoff-carburante/SPEC.md
   * "Il valore che scrivi tu vince"). Wins over whatever Garmin reports until cleared
   * -- sent as `weight_kg` on every /nutrition/targets and /nutrition/narrative call,
   * which is what turns it into `weight_source: "manual"` server-side. */
  manualWeight: { weightKg: number; setOn: string } | null;
  /** "Oggi mi alleno la sera": when today's session happens, said by the user for one
   * date only. Every other day the time comes from the activities themselves (see
   * lib/trainingHabits.ts) -- a choice that stuck forever would quietly replace the
   * habit it was meant to correct once. */
  trainingSlotOverride: { date: string; slot: SessionSlot } | null;

  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  setManualWeight: (weightKg: number | null) => void;
  setTrainingSlotOverride: (date: string, slot: SessionSlot | null) => void;

  addJobHistory: (entry: WriteJobHistoryEntry) => void;
}

const defaultPrefs: Prefs = {
  avvisamiSeIlCorpoNonRegge: true,
  menoMovimento: false,
};

export const usePassoStore = create<PassoStore>()(
  persist(
    (set) => ({
      prefs: defaultPrefs,
      writeJobHistory: [],
      manualWeight: null,
      trainingSlotOverride: null,

      setPref: (key, value) => set((state) => ({ prefs: { ...state.prefs, [key]: value } })),
      setManualWeight: (weightKg) =>
        set({ manualWeight: weightKg != null ? { weightKg, setOn: new Date().toISOString() } : null }),
      setTrainingSlotOverride: (date, slot) => set({ trainingSlotOverride: slot ? { date, slot } : null }),

      addJobHistory: (entry) =>
        set((state) => ({ writeJobHistory: [entry, ...state.writeJobHistory].slice(0, 20) })),
    }),
    {
      name: "passo-device-state",
      // Only prefs, history and the two typed values are persisted here. `plan` lives in the TanStack
      // Query cache instead (see usePlanQuery in queries.ts), and diff/calendar/body
      // data are TanStack Query cache only too (design.md's state-mapping table),
      // never written to this store.
      partialize: (state) => ({
        prefs: state.prefs,
        writeJobHistory: state.writeJobHistory,
        manualWeight: state.manualWeight,
        trainingSlotOverride: state.trainingSlotOverride,
      }),
      // zustand/persist's default merge is a single shallow spread of the persisted
      // blob over the fresh state -- a partial `prefs` (an older app version, the blob a
      // logout leaves behind) would replace the whole object instead of filling gaps.
      // Only the fields that still exist are taken: retired ones are not carried along.
      merge: (persistedState, currentState) => {
        if (typeof window !== "undefined") preserveLegacyPlan(localStorage);
        const persisted = (persistedState ?? {}) as Partial<PassoStore>;
        const prefs = { ...currentState.prefs, ...persisted.prefs };
        return {
          ...currentState,
          prefs: { avvisamiSeIlCorpoNonRegge: prefs.avvisamiSeIlCorpoNonRegge, menoMovimento: prefs.menoMovimento },
          writeJobHistory: persisted.writeJobHistory ?? currentState.writeJobHistory,
          manualWeight: persisted.manualWeight ?? currentState.manualWeight,
          trainingSlotOverride: persisted.trainingSlotOverride ?? currentState.trainingSlotOverride,
        };
      },
    }
  )
);
