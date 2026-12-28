"use client";

import { create } from "zustand";

/** Transient (non-persisted) wall-clock start of the in-flight write job, so /sync can
 * hand a duration to writeJobHistory when the job finishes: the backend doesn't track
 * job timing. */
interface SyncFlowStore {
  startedAt: number | null;
  markStarted: () => void;
  clear: () => void;
}

export const useSyncFlowStore = create<SyncFlowStore>((set) => ({
  startedAt: null,
  markStarted: () => set({ startedAt: Date.now() }),
  clear: () => set({ startedAt: null }),
}));
