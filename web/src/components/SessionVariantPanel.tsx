"use client";

import { useState } from "react";
import { LightningIcon } from "@/components/Icons";
import { Badge, Notice, Section } from "@/components/ui";
import { ApiError } from "@/lib/apiClient";
import { dis } from "@/lib/disabled";
import {
  circuitRows,
  formatMinutes,
  groupDistanceKm,
  groupSteps,
  sessionFallbackPaceSecPerKm,
  stepGroupParts,
} from "@/lib/format";
import { useGenerateSessionVariant } from "@/lib/queries";
import { sessionDistanceKm, sessionDurationMinutes } from "@/lib/sessionVisuals";
import type { SessionVariantResponse, TrainingSession, VariantPresetId } from "@/lib/types";

const PRESETS: Array<{ id: VariantPresetId; label: string; hint: string }> = [
  { id: "no_hills", label: "Senza salite", hint: "Variante equivalente su percorso in piano" },
  { id: "treadmill", label: "Tapis roulant", hint: "Passi a tempo con pendenza all'1%" },
  { id: "short_30m", label: "Ho 30 min", hint: "Versione compatta da ~30 minuti" },
  { id: "heavy_legs", label: "Gambe pesanti", hint: "Scarico leggero che protegge la settimana" },
  { id: "indoor_alt", label: "Pioggia / indoor", hint: "Alternativa al coperto coerente col piano" },
  { id: "low_impact", label: "Basso impatto", hint: "Riduce lo stress su articolazioni e tendini" },
];

const PHASE_COLOR: Record<string, string> = {
  warmup: "var(--sport-easy)",
  interval: "var(--accent)",
  recovery: "var(--sport-long)",
  rest: "var(--sport-rest)",
  cooldown: "var(--sport-easy)",
};

interface SessionVariantPanelProps {
  session: TrainingSession;
  sessionId?: string;
  onApply: (variant: TrainingSession) => Promise<boolean>;
  applyLabel?: string;
  applying?: boolean;
}

/** Interactive panel inside workout detail allowing the athlete to ask the coach LLM
 * (or pick a quick scripted preset) for an alternative version consistent with the plan and week. */
export function SessionVariantPanel({
  session,
  sessionId,
  onApply,
  applyLabel = "Applica al piano",
  applying = false,
}: SessionVariantPanelProps) {
  const [selectedPreset, setSelectedPreset] = useState<VariantPresetId | null>(null);
  const [instruction, setInstruction] = useState("");
  const [proposal, setProposal] = useState<SessionVariantResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previousSession, setPreviousSession] = useState<TrainingSession | null>(null);
  const [appliedBanner, setAppliedBanner] = useState<string | null>(null);
  const [isApplying, setIsApplying] = useState(false);

  const generateMutation = useGenerateSessionVariant();

  async function handleGenerate(event?: React.FormEvent) {
    if (event) event.preventDefault();
    if ((!instruction.trim() && !selectedPreset) || generateMutation.isPending) return;
    setError(null);
    setAppliedBanner(null);
    try {
      const res = await generateMutation.mutateAsync({
        session_id: sessionId ?? null,
        session: sessionId ? null : session,
        instruction: instruction.trim(),
        preset: selectedPreset,
      });
      setProposal(res);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof DOMException && err.name === "TimeoutError"
            ? "La generazione ha impiegato troppo tempo. Riprova tra un attimo."
            : "Non sono riuscito a generare la variante. Riprova tra poco."
      );
    }
  }

  async function handleApply() {
    if (!proposal || isApplying || applying) return;
    setError(null);
    setIsApplying(true);
    const snapshot: TrainingSession = {
      ...session,
      steps: session.steps,
    };
    try {
      const ok = await onApply(proposal.session);
      if (ok) {
        setPreviousSession(snapshot);
        setAppliedBanner(`Variante "${proposal.session.title}" applicata.`);
        setProposal(null);
        setInstruction("");
        setSelectedPreset(null);
      } else {
        setError("Salvataggio della variante non riuscito. La seduta originale è rimasta invariata.");
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Non sono riuscito ad applicare la variante."
      );
    } finally {
      setIsApplying(false);
    }
  }

  async function handleUndo() {
    if (!previousSession || isApplying || applying) return;
    setError(null);
    setIsApplying(true);
    try {
      const ok = await onApply(previousSession);
      if (ok) {
        setPreviousSession(null);
        setAppliedBanner(null);
      } else {
        setError("Non sono riuscito a ripristinare la seduta originale.");
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Non sono riuscito a ripristinare la seduta originale."
      );
    } finally {
      setIsApplying(false);
    }
  }

  const canGenerate = (instruction.trim().length > 0 || selectedPreset !== null) && !generateMutation.isPending;
  const origMinutes = Math.round(sessionDurationMinutes(session));
  const origKm = sessionDistanceKm(session);

  const previewSession = proposal?.session ?? null;
  const previewGroups = previewSession ? groupSteps(previewSession.steps) : [];
  const previewIsStrength =
    previewSession?.sport === "calisthenics" || previewSession?.sport === "strength_training";
  const previewFallbackPace = previewSession ? sessionFallbackPaceSecPerKm(previewSession.steps) : undefined;
  const previewMinutes = previewSession ? Math.round(sessionDurationMinutes(previewSession)) : 0;
  const previewKm = previewSession ? sessionDistanceKm(previewSession) : 0;

  return (
    <Section icon={<LightningIcon aria-hidden="true" />} title="Adatta questa seduta" id="session-variant">
      <div className="card stack">
        <p className="card-text" style={{ marginTop: 0 }}>
          Chiedi una variante in accordo con il piano e il resto della settimana: scegli una situazione rapida o scrivi la tua richiesta.
        </p>

        {appliedBanner && (
          <Notice
            tone="ok"
            title="Variante applicata"
            action={
              previousSession && (
                <button
                  type="button"
                  className="btn"
                  data-size="sm"
                  data-track="session.variant-undo"
                  disabled={isApplying || applying}
                  onClick={handleUndo}
                >
                  Ripristina originale
                </button>
              )
            }
          >
            {appliedBanner}
          </Notice>
        )}

        <form className="stack" onSubmit={handleGenerate}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }} role="group" aria-label="Situazioni rapide">
            {PRESETS.map((item) => {
              const active = selectedPreset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="btn"
                  data-size="sm"
                  data-variant={active ? "primary" : undefined}
                  aria-pressed={active}
                  title={item.hint}
                  data-track={`session.variant-preset-${item.id}`}
                  onClick={() => setSelectedPreset(active ? null : item.id)}
                  style={{ borderRadius: "var(--radius-pill)" }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <label className="field">
            <span>Cosa vuoi cambiare?</span>
            <textarea
              rows={2}
              value={instruction}
              maxLength={600}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder='Es. "Oggi non ho salite vicino, dammi una variante in piano"'
              data-track="session.variant-input"
            />
          </label>

          <div className="actions" style={{ marginTop: 0 }}>
            <button
              type="submit"
              className="btn"
              data-variant="accent"
              data-track="session.variant-generate"
              {...dis(!canGenerate, generateMutation.isPending ? "in_caricamento" : "scrivi_richiesta_variante")}
            >
              {generateMutation.isPending ? "Preparo la variante…" : "Genera variante"}
            </button>
          </div>
        </form>

        {error && (
          <div className="notice" data-tone="danger" role="alert">
            <p>{error}</p>
          </div>
        )}

        {proposal && previewSession && (
          <div
            className="stack"
            style={{
              paddingTop: 14,
              borderTop: "1px solid var(--line)",
            }}
            aria-live="polite"
          >
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: "var(--text-lg)" }}>{previewSession.title}</h3>
              <Badge tone={proposal.source === "ai" ? "accent" : "neutral"}>
                {proposal.source === "ai" ? "Coach AI" : "Variante guidata"}
              </Badge>
            </div>

            <p className="muted figure" style={{ margin: 0, fontSize: "var(--text-sm)" }}>
              {previewMinutes > 0 && (
                <>
                  {formatMinutes(previewMinutes)}
                  {origMinutes > 0 && origMinutes !== previewMinutes && ` (prima ${formatMinutes(origMinutes)})`}
                </>
              )}
              {!previewIsStrength && previewKm > 0 && (
                <>
                  {previewMinutes > 0 ? " · " : ""}
                  {previewKm.toLocaleString("it-IT", { maximumFractionDigits: 1 })} km
                  {origKm > 0 && Math.abs(origKm - previewKm) >= 0.4
                    ? ` (prima ${origKm.toLocaleString("it-IT", { maximumFractionDigits: 1 })} km)`
                    : ""}
                </>
              )}
            </p>

            <div className="notice" data-tone="neutral">
              <p>{proposal.reason}</p>
            </div>

            {previewSession.description && (
              <p className="card-text" style={{ margin: 0 }}>{previewSession.description}</p>
            )}

            {proposal.warnings.length > 0 && (
              <div className="notice" data-tone="warn" role="status">
                <div>
                  <strong>Attenzione alla settimana</strong>
                  {proposal.warnings.map((w) => (
                    <p key={w.fingerprint}>{w.message}</p>
                  ))}
                </div>
              </div>
            )}

            {previewGroups.length > 0 && (
              <ol className="list" style={{ listStyle: "none", margin: 0 }}>
                {previewGroups.map((group, i) => {
                  const km = previewIsStrength ? 0 : groupDistanceKm(group, previewFallbackPace);
                  const circuit = group.reps > 1 || group.extra.length > 0 ? circuitRows(group) : null;
                  if (circuit) {
                    return (
                      <li key={group.startIndex ?? i}>
                        <div className="row" style={{ alignItems: "stretch" }}>
                          <span aria-hidden="true" style={{ width: 4, borderRadius: 2, background: PHASE_COLOR[group.kind] ?? "var(--line-strong)", flex: "none" }} />
                          <span className="row-main">
                            <span className="row-title">{group.reps > 1 ? `${group.reps} giri` : "Circuito"}</span>
                            <ol style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "grid", gap: 8 }}>
                              {circuit.map((row, k) => (
                                <li key={k} style={{ display: "flex", gap: 10 }}>
                                  <span className="figure muted" style={{ minWidth: 18 }}>{k + 1}</span>
                                  <span style={{ display: "grid" }}>
                                    <span style={{ fontWeight: 600 }}>{row.label}</span>
                                    {row.detail && <span className="row-meta figure" style={{ fontVariationSettings: "normal" }}>{row.detail}</span>}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          </span>
                          {km > 0 && <span className="row-end figure" style={{ color: "var(--ink)" }}>{km.toLocaleString("it-IT", { maximumFractionDigits: 1 })} km</span>}
                        </div>
                      </li>
                    );
                  }
                  const { label, detail } = stepGroupParts(group);
                  return (
                    <li key={group.startIndex ?? i}>
                      <div className="row" style={{ alignItems: "stretch" }}>
                        <span aria-hidden="true" style={{ width: 4, borderRadius: 2, background: PHASE_COLOR[group.kind] ?? "var(--line-strong)", flex: "none" }} />
                        <span className="row-main">
                          <span className="row-title">{label}</span>
                          {detail && <span className="row-meta figure" style={{ fontVariationSettings: "normal" }}>{detail}</span>}
                        </span>
                        {km > 0 && <span className="row-end figure" style={{ color: "var(--ink)" }}>{km.toLocaleString("it-IT", { maximumFractionDigits: 1 })} km</span>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            <div className="actions" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn"
                data-variant="primary"
                data-track="session.variant-apply"
                disabled={isApplying || applying}
                onClick={handleApply}
              >
                {isApplying || applying ? "Applico…" : applyLabel}
              </button>
              <button
                type="button"
                className="btn"
                data-track="session.variant-regenerate"
                disabled={generateMutation.isPending || isApplying || applying}
                onClick={() => handleGenerate()}
              >
                Rigenera
              </button>
              <button
                type="button"
                className="btn"
                data-variant="quiet"
                data-track="session.variant-cancel"
                disabled={isApplying || applying}
                onClick={() => setProposal(null)}
              >
                Annulla
              </button>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}
