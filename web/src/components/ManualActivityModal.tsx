"use client";

import { useStoredForm } from "@/lib/storedForm";
import { useId, useState } from "react";
import { useCreateManualActivity, useUpdateManualActivity } from "@/lib/queries";
import { currentDayKey } from "@/lib/today";
import { CloseIcon } from "@/components/Icons";
import { ModalDialog } from "@/components/ModalDialog";
import { Button } from "@/components/v2";
import { dis } from "@/lib/disabled";
import { describeError } from "@/lib/errorText";
import { MANUAL_ACTIVITY_SPORTS, manualActivityForm, manualActivityPayload } from "@/lib/manualActivity";
import { useDisplayUnits } from "@/lib/settings";
import type { StoredActivity } from "@/lib/types";

const QUICK_MINUTES = [30, 45, 60, 90, 120];

interface ManualActivityModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (saved: StoredActivity) => void;
  defaultDate?: string;
  /** The activity being edited; without it the form adds a new one. */
  activity?: StoredActivity;
}

export function ManualActivityModal({ isOpen, ...props }: ManualActivityModalProps) {
  // Mounted only while open: the day offered is the one of the opening, not of the screen.
  return isOpen ? <ManualActivityForm {...props} /> : null;
}

const fieldLabel: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".04em", color: "var(--ink-2)", marginBottom: 4 };
const control: React.CSSProperties = { width: "100%", minHeight: 44, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line-strong)", background: "var(--bg)", color: "var(--ink)", fontSize: 16 };

function ManualActivityForm({ onClose, onSaved, defaultDate, activity }: Omit<ManualActivityModalProps, "isOpen">) {
  const id = useId();
  const createMutation = useCreateManualActivity();
  const updateMutation = useUpdateManualActivity();
  const saving = createMutation.isPending || updateMutation.isPending;
  // What has been typed stays until it is saved or the user gives up on it.
  const close = () => { if (!saving) onClose(); };
  const units = useDisplayUnits();
  const [today] = useState(() => defaultDate || currentDayKey());
  const form = useStoredForm(
    activity ? `attivita-manuale:${activity.activity_id}:${units}` : "attivita-manuale",
    manualActivityForm(activity, today, units),
  );
  const { sport, day, durationMin, distance, title, rpe, notes } = form.value;
  const setSport = (next: string) => form.set("sport", next);
  const setDay = (next: string) => form.set("day", next);
  const setDurationMin = (next: number) => form.set("durationMin", next);
  const setTitle = (next: string) => form.set("title", next);
  const setRpe = (next: number) => form.set("rpe", next);
  const setNotes = (next: string) => form.set("notes", next);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    if (!durationMin || durationMin <= 0) {
      setError("Inserisci una durata valida in minuti.");
      return;
    }

    const payload = manualActivityPayload(form.value, units, activity);
    try {
      const saved = activity
        ? await updateMutation.mutateAsync({ activityId: activity.activity_id, payload })
        : await createMutation.mutateAsync(payload);
      onClose();
      onSaved?.(saved.activity);
    } catch (err) {
      setError(describeError(err, "Non riesco a salvare l’attività. Riprova.").message);
    }
  }

  const rpeDescription =
    rpe <= 3 ? "Leggero (attivazione blanda)" : rpe <= 6 ? "Moderato (impegno costante)" : rpe <= 8 ? "Intenso / Duro (scatti, fatica)" : "Massimale / Devastante (fino all'ultima goccia)";

  return (
    <ModalDialog
      open
      onClose={close}
      ariaLabel={activity ? "Modifica attività" : "Registra attività senza orologio"}
      variant="center"
      zIndex={9999}
    >
      <div
        className="card"
        style={{
          width: "100%",
          maxWidth: 480,
          maxHeight: "90vh",
          overflowY: "auto",
          background: "var(--bg)",
          padding: 24,
          borderRadius: 16,
          boxShadow: "var(--shadow-float)",
          position: "relative",
        }}
      >
        <button
          type="button"
          onClick={close}
          style={{
            position: "absolute",
            top: 8,
            right: 8,
            width: 44,
            height: 44,
            display: "grid",
            placeItems: "center",
            background: "transparent",
            border: "none",
            cursor: "pointer",
            color: "var(--ink-2)",
          }}
          aria-label="Chiudi"
          {...dis(saving, "in_caricamento")}
        >
          <CloseIcon aria-hidden="true" />
        </button>

        <h3 style={{ margin: "0 44px 6px 0", fontSize: 18, fontWeight: 700, color: "var(--ink)" }}>
          {activity ? "Modifica attività" : "Registra attività senza orologio"}
        </h3>
        {!activity && (
          <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--ink-2)", lineHeight: 1.4 }}>
            Hai giocato a calcetto, beach volley o fatto un allenamento senza smartwatch? Inseriscilo per dare contesto reale all&apos;app e all&apos;AI Coach sul tuo affaticamento.
          </p>
        )}

        {error && (
          <div role="alert" style={{ background: "var(--danger-soft)", color: "var(--text)", padding: "8px 12px", borderRadius: 8, fontSize: 13, marginBottom: 14 }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div role="group" aria-labelledby={`${id}-sport`}>
            <span id={`${id}-sport`} style={fieldLabel}>
              Sport
            </span>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 120px), 1fr))", gap: 6 }}>
              {MANUAL_ACTIVITY_SPORTS.map((s) => {
                const active = sport === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSport(s.id)}
                    style={{
                      minHeight: 44,
                      minWidth: 0,
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "8px 10px",
                      borderRadius: 8,
                      border: active ? "1.5px solid var(--ink)" : "1px solid var(--line)",
                      background: active ? "var(--ink)" : "var(--bg)",
                      color: active ? "var(--bg)" : "var(--ink)",
                      fontSize: 14,
                      fontWeight: active ? 700 : 500,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span aria-hidden="true">{s.icon}</span>
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
            <div>
              <label htmlFor={`${id}-day`} style={fieldLabel}>
                Giorno
              </label>
              <input
                id={`${id}-day`}
                type="date"
                required
                value={day}
                onChange={(e) => setDay(e.target.value)}
                style={control}
              />
            </div>
            <div>
              <label htmlFor={`${id}-min`} style={fieldLabel}>
                Durata (min)
              </label>
              <input
                id={`${id}-min`}
                type="number"
                min={5}
                max={600}
                value={durationMin || ""}
                onChange={(e) => setDurationMin(Number(e.target.value))}
                style={control}
              />
            </div>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: -6 }}>
            {QUICK_MINUTES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={durationMin === m}
                onClick={() => setDurationMin(m)}
                style={{
                  minHeight: 44,
                  minWidth: 44,
                  color: "var(--ink)",
                  padding: "3px 10px",
                  borderRadius: "var(--radius-pill, 999px)",
                  border: durationMin === m ? "1px solid var(--ink)" : "1px solid var(--line)",
                  background: durationMin === m ? "var(--surface-sunk)" : "transparent",
                  fontSize: 12,
                  fontWeight: durationMin === m ? 700 : 500,
                  cursor: "pointer",
                }}
              >
                {m} min
              </button>
            ))}
          </div>

          <div>
            <label htmlFor={`${id}-distance`} style={fieldLabel}>Distanza ({units}, opzionale)</label>
            <input id={`${id}-distance`} type="number" min={0} step="any" inputMode="decimal" value={distance}
              onChange={(e) => form.set("distance", e.target.value)} style={control} />
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 4 }}>
              <label htmlFor={`${id}-rpe`} style={{ ...fieldLabel, marginBottom: 0 }}>
                Sforzo percepito (RPE: {rpe}/10)
              </label>
              <span style={{ fontSize: 12, color: "var(--accent-ink)", fontWeight: 600 }}>{rpeDescription}</span>
            </div>
            <input
              id={`${id}-rpe`}
              type="range"
              min={1}
              max={10}
              value={rpe}
              onChange={(e) => setRpe(Number(e.target.value))}
              style={{ width: "100%", minHeight: 44, cursor: "pointer", accentColor: "var(--brand-text)" }}
            />
          </div>

          <div>
            <label htmlFor={`${id}-title`} style={fieldLabel}>
              Titolo / Descrizione (opzionale)
            </label>
            <input
              id={`${id}-title`}
              type="text"
              placeholder="Es: Partita 5vs5 al campo sintetico"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              style={control}
            />
          </div>

          <div>
            <label htmlFor={`${id}-notes`} style={fieldLabel}>
              Note per il Coach (opzionale)
            </label>
            <textarea
              id={`${id}-notes`}
              placeholder="Es: Gambe pesanti, sabbia profonda, tanti scatti ed eccentrici..."
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              style={{ ...control, resize: "none" }}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) max-content", gap: 10, marginTop: 8 }}>
            <Button
              type="submit"
              busy={saving}
              busyLabel="Salvo…"
              data-track={activity ? "manual-activity.update" : "manual-activity.save"}
            >
              {activity ? "Salva modifiche" : "Salva nel calendario"}
            </Button>
            <Button
              inline
              variant="secondary"
              onClick={close}
              disabled={saving}
              data-track="manual-activity.cancel"
            >
              Annulla
            </Button>
          </div>
        </form>
      </div>
    </ModalDialog>
  );
}
