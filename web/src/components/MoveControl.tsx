"use client";

import { useState } from "react";
import { dis } from "@/lib/disabled";

interface MoveControlProps {
  date: string;
  minDate?: string;
  defaultTarget?: string;
  label?: string;
  busy: boolean;
  trackPrefix: string;
  onMove: (date: string) => void;
}

/** Date picker control to reschedule a session or workout to another day. */
export function MoveControl({
  date,
  minDate,
  defaultTarget,
  label = "Sposta",
  busy,
  trackPrefix,
  onMove,
}: MoveControlProps) {
  const initialTarget = defaultTarget && defaultTarget !== date ? defaultTarget : date;
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(initialTarget);

  const invalid = !target || target === date || (minDate != null && target < minDate);

  if (!open) {
    return (
      <button
        type="button"
        className="btn"
        style={{ flex: 1 }}
        data-track={`${trackPrefix}.move-open`}
        onClick={() => {
          setTarget(initialTarget);
          setOpen(true);
        }}
      >
        {label}
      </button>
    );
  }

  return (
    <form
      style={{ flex: "2 1 280px", display: "flex", gap: 8, alignItems: "flex-end" }}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || invalid) return;
        onMove(target);
      }}
    >
      <label className="field" style={{ flex: 1 }}>
        <span className="sr-only">Nuovo giorno</span>
        <input
          type="date"
          value={target}
          min={minDate}
          required
          onChange={(e) => setTarget(e.target.value)}
          data-track={`${trackPrefix}.move-date`}
        />
      </label>
      <button
        type="submit"
        className="btn"
        data-variant="accent"
        data-track={`${trackPrefix}.move-confirm`}
        {...dis(busy || invalid, busy ? "in_caricamento" : "scegli_un_altro_giorno")}
      >
        {busy ? "Sposto…" : label}
      </button>
      <button
        type="button"
        className="btn"
        data-variant="quiet"
        aria-label="Annulla spostamento"
        data-track={`${trackPrefix}.move-cancel`}
        onClick={() => setOpen(false)}
      >
        ✕
      </button>
    </form>
  );
}
