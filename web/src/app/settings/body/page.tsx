"use client";
import { CheckIcon } from "@/components/Icons";
import { HeartIcon as ScreenSymbol } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import { useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { SlideUp, WordIn } from "@/components/motion/primitives";
import { PencilIcon } from "@/components/Icons";
import { useMountOnce } from "@/lib/motion";
import { useBodyMetrics } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useScreenReady } from "@/lib/useScreenReady";

function ageFromBirthDate(birthDate: string): number {
  const birth = new Date(birthDate);
  const today = new Date();
  const age = today.getFullYear() - birth.getFullYear();
  const beforeBirthday = today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate());
  return beforeBirthday ? age - 1 : age;
}

function formatDay(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("it-IT", { day: "numeric", month: "long" });
}

function formatWeight(kg: number): string {
  return kg.toFixed(1).replace(".", ",");
}

interface EffectiveWeight {
  weightKg: number;
  source: "scale" | "profile" | "manual";
  label: string;
}

export default function BodySettingsPage() {
  const animate = useMountOnce("settings-body");
  const { data: metrics, isLoading } = useBodyMetrics();
  useScreenReady(!isLoading);
  const manualWeight = usePassoStore((s) => s.manualWeight);
  const setManualWeight = usePassoStore((s) => s.setManualWeight);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const effective: EffectiveWeight | null = manualWeight
    ? { weightKg: manualWeight.weightKg, source: "manual", label: "inserito da te" }
    : metrics?.weight_kg != null && metrics.source
      ? {
          weightKg: metrics.weight_kg,
          source: metrics.source,
          label:
            metrics.source === "scale"
              ? `dalla bilancia Garmin${metrics.measured_on ? ` · ${formatDay(metrics.measured_on)}` : ""}`
              : "dal profilo Garmin",
        }
      : null;

  const age = metrics?.birth_date ? ageFromBirthDate(metrics.birth_date) : null;
  const hasProfileDetail = metrics?.height_cm != null || age != null;

  function startEdit() {
    setDraft(effective ? formatWeight(effective.weightKg) : "");
    setEditing(true);
  }

  function save() {
    const parsed = Number(draft.replace(",", "."));
    if (Number.isFinite(parsed) && parsed > 0) setManualWeight(parsed);
    setEditing(false);
  }

  const weightInputStyle: React.CSSProperties = {
    flex: 1,
    fontSize: 26,
    fontWeight: 500,
    border: "none",
    background: "var(--sabbia)",
    borderRadius: "var(--radius-chip)",
    padding: "12px 16px",
    color: "var(--inchiostro)",
  };

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/settings" />
          <span className="detail-caption">impostazioni</span>
        </div>
      </div>

      <WordIn active={animate} as="h1" className="page-title" style={{ fontSize: 30 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />
        Il tuo corpo
      </WordIn>

      {isLoading ? (
        <p className="card-text">Carico i dati…</p>
      ) : effective ? (
        <SlideUp active={animate} delayMs={100} className="card stack">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span className="stat-label" style={{ fontWeight: 600 }}>Peso</span>
            {!editing && (
              <button data-track="settings.body.startedit"
                type="button"
                onClick={startEdit}
                className="btn"
                data-size="sm"
              >
                <PencilIcon size={13} aria-hidden="true" /> Modifica
              </button>
            )}
          </div>

          {editing ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <input
                autoFocus
                inputMode="decimal"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && save()}
                placeholder="68,0"
                className="font-mono"
                style={{ ...weightInputStyle, fontSize: 30 }}
              />
              <button data-track="settings.body.save"
                type="button"
                onClick={save}
                className="btn"
                data-variant="primary"
              >
                <CheckIcon className="action-symbol" aria-hidden="true" />Salva
              </button>
            </div>
          ) : (
            <button data-track="settings.body.startedit-2" type="button" onClick={startEdit} style={{ display: "block", background: "none", border: "none", padding: 0, textAlign: "left", cursor: "pointer" }}>
              <span className="font-mono" style={{ fontSize: 40, fontWeight: 500, color: "var(--ink)" }}>
                {formatWeight(effective.weightKg)}
              </span>
              <span style={{ fontSize: 15, marginLeft: 6, color: "var(--ink-2)" }}>kg</span>
            </button>
          )}

          <p className="field-hint" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: 0 }}>{effective.label}</p>

          {hasProfileDetail && (
            <>
              <div style={{ height: 1, background: "var(--line)" }} />
              <div style={{ display: "flex", alignItems: "flex-end", gap: 24, flexWrap: "wrap" }}>
                {metrics?.height_cm != null && (
                  <div className="stat">
                    <span className="stat-label">altezza</span>
                    <span className="stat-value font-mono" style={{ fontSize: 18 }}>
                      {metrics.height_cm} <small>cm</small>
                    </span>
                  </div>
                )}
                {age != null && (
                  <div className="stat">
                    <span className="stat-label">età</span>
                    <span className="stat-value font-mono" style={{ fontSize: 18 }}>{age}</span>
                  </div>
                )}
                <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--ink-2)" }}>dal profilo Garmin</span>
              </div>
            </>
          )}
        </SlideUp>
      ) : (
        <SlideUp active={animate} delayMs={100} className="card stack">
          <div>
            <p className="card-title">Non ho il tuo peso</p>
            <p className="card-text">
              Garmin non me lo passa. Serve per calcolare quanti carboidrati ti servono: senza, uso 70 kg di riferimento.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <input
              inputMode="decimal"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
              placeholder="68,0"
              className="font-mono"
              style={weightInputStyle}
            />
            <button data-track="settings.body.save-2"
              type="button"
              onClick={save}
              {...dis(!draft, "dati_non_caricati")}
              className="btn"
              data-variant="primary"
            >
              <CheckIcon className="action-symbol" aria-hidden="true" />Salva
            </button>
          </div>
        </SlideUp>
      )}

      {!effective && (
        <SlideUp active={animate} delayMs={180} className="card" style={{ background: "var(--surface-sunk)" }}>
          <p className="font-serif-italic" style={{ fontSize: 14.5, color: "var(--ink-2)", margin: 0 }}>
            Puoi anche non dirmelo. Continuo a lavorare con dei range di riferimento, te lo scrivo ogni volta che lo faccio.
          </p>
        </SlideUp>
      )}

      {!effective && hasProfileDetail && (
        <SlideUp active={animate} delayMs={260} className="card" style={{ display: "flex", alignItems: "flex-end", gap: 24, flexWrap: "wrap" }}>
          {metrics?.height_cm != null && (
            <div className="stat">
              <span className="stat-label">altezza</span>
              <span className="stat-value font-mono" style={{ fontSize: 18 }}>
                {metrics.height_cm} <small>cm</small>
              </span>
            </div>
          )}
          {age != null && (
            <div className="stat">
              <span className="stat-label">età</span>
              <span className="stat-value font-mono" style={{ fontSize: 18 }}>{age}</span>
            </div>
          )}
          <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--ink-2)" }}>dal profilo Garmin</span>
        </SlideUp>
      )}

      {effective && (
        <SlideUp active={animate} delayMs={220} className="notice" data-tone="info">
          <div>
            <strong style={{ display: "block", marginBottom: 4 }}><ScreenSymbol className="action-symbol" aria-hidden="true" />A cosa serve il peso</strong>
            <p className="font-serif-italic" style={{ margin: 0 }}>
              Solo a calcolare quanti carboidrati ti servono nei giorni duri. Non lo confronto con niente e non lo metto in un grafico.
            </p>
          </div>
        </SlideUp>
      )}

      {effective && (
        <SlideUp active={animate} delayMs={280} className="card">
          <p className="card-title">Il valore che scrivi tu vince</p>
          <p className="card-text">finché non lo cancelli, ignoro quello di Garmin</p>
        </SlideUp>
      )}

      {effective?.source === "manual" && (
        <button data-track="settings.body.setmanualweight"
          type="button"
          onClick={() => setManualWeight(null)}
          className="btn"
          data-variant="quiet"
          data-block
        >
          Torna a usare il peso di Garmin
        </button>
      )}
    </div>
  );
}
