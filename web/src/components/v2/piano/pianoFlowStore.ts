"use client";

import { create } from "zustand";

/** Transient hand-off between /diff → /confirm-deletions → /diff (not persisted):
 * which changed watch workouts the user agreed to delete-and-rewrite, and whether the
 * deletions of a replaced program were read and confirmed. Keyed by what they describe so
 * a stale answer never carries over to another plan or draft. */
interface PianoFlowStore {
  /** Plan mode: `scheduled_workout_id`s confirmed for delete-and-rewrite. */
  confirmedChanged: number[] | null;
  /** Fingerprint of the diff the confirmation belongs to. */
  changedKey: string | null;
  /** Draft mode: deletions confirmed for this draft id + validation token. */
  draftAck: string | null;
  setConfirmedChanged: (key: string, ids: number[]) => void;
  setDraftAck: (key: string | null) => void;
}

export const usePianoFlow = create<PianoFlowStore>((set) => ({
  confirmedChanged: null,
  changedKey: null,
  draftAck: null,
  setConfirmedChanged: (key, ids) => set({ changedKey: key, confirmedChanged: ids }),
  setDraftAck: (key) => set({ draftAck: key }),
}));
