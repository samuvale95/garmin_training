"use client";

import { useState } from "react";
import { SlideUp } from "@/components/motion/primitives";
import { MoonIcon, LightningIcon, TargetIcon } from "@/components/Icons";
import { Explainer } from "@/components/BodyCards";
import type { PersonalCorrelationsData } from "@/lib/types";

interface PersonalCorrelationsCardProps {
  data: PersonalCorrelationsData;
  animate?: boolean;
  delayMs?: number;
}

const SIGNIFICANCE_STYLE: Record<string, { label: string; color: string; bg: string }> = {
  forte: { label: "Forte impatto", color: "var(--sport-cali-ink)", bg: "var(--sport-cali-soft)" },
  moderata: { label: "Impatto evidente", color: "var(--sport-cali)", bg: "var(--sport-cali-soft)" },
  preliminare: { label: "Tendenza iniziale", color: "var(--ink-2)", bg: "var(--surface-sunk)" },
  insufficiente: { label: "Pochi dati registrati", color: "var(--ink-3)", bg: "var(--surface-sunk)" },
};

export function PersonalCorrelationsCard({ data, animate = true, delayMs = 0 }: PersonalCorrelationsCardProps) {
  const [showRuns, setShowRuns] = useState(false);
  const isAccumulating = data.status === "dati_insufficienti";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 1. Header & Summary Card */}
      <SlideUp
        active={animate}
        delayMs={delayMs}
        style={{
          background: "linear-gradient(180deg, var(--surface-2) 0%, var(--surface) 100%)",
          borderRadius: "var(--radius-hero)",
          padding: 20,
          border: "1px solid var(--line)",
          boxShadow: "none",
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <MoonIcon size={14} style={{ color: "var(--sport-cali)" }} />
            <p
              style={{
                fontSize: 12,
                fontWeight: 700,
                margin: 0,
                color: "var(--sport-cali-ink)",
              }}
            >
              Impatto Sonno & HRV
            </p>
          </div>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              padding: "3px 10px",
              borderRadius: "var(--radius-pill)",
              background: "var(--sport-cali-soft)",
              color: "var(--sport-cali-ink)",
            }}
          >
            {data.status === "dati_insufficienti" ? "Raccolta dati" : "90 giorni"}
          </span>
        </div>

        <p style={{ font: "600 19px/1.25 var(--font-sans)", letterSpacing: "-.01em", margin: "10px 0 6px", color: "var(--ink)" }}>
          {data.headline}
        </p>
        <p className="font-serif-italic" style={{ fontSize: 13.5, color: "var(--ink-2)", margin: 0, lineHeight: 1.45 }}>
          {data.summary}
        </p>

        {isAccumulating && (
          <p className="font-serif-italic" style={{ fontSize: 12.5, color: "var(--ink-3)", marginTop: 12 }}>
            Indossa l&apos;orologio di notte: bastano poche settimane per capire come il sonno influenza i tuoi ritmi.
          </p>
        )}
      </SlideUp>

      {/* 2. Insights List */}
      {!isAccumulating && data.insights.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {data.insights.map((ins, i) => {
            const sig = SIGNIFICANCE_STYLE[ins.significance] ?? SIGNIFICANCE_STYLE.preliminare;
            return (
              <SlideUp
                key={ins.title}
                active={animate}
                delayMs={delayMs + 60 + i * 50}
                style={{
                  background: "var(--surface)",
                  borderRadius: "var(--radius-hero)",
                  padding: 18,
                  border: "1px solid rgba(129, 140, 248, 0.18)",
                  boxShadow: "none",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "var(--sport-cali-ink)" }}>
                    {ins.title}
                  </span>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: sig.color,
                      background: sig.bg,
                      padding: "2px 8px",
                      borderRadius: "var(--radius-pill)",
                    }}
                  >
                    {sig.label}
                  </span>
                </div>

                <p style={{ font: "600 16px/1.25 var(--font-sans)", margin: "4px 0 8px", color: "var(--ink)" }}>
                  {ins.headline}
                </p>

                {/* Comparison chips */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, margin: "10px 0" }}>
                  <div style={{ background: "var(--ok-soft)", padding: "10px 12px", borderRadius: "var(--radius-card)", border: "1px solid var(--line)" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "var(--ok)" }}>
                      {ins.good_band_label}
                    </span>
                    <p className="font-mono" style={{ fontSize: 14, fontWeight: 700, margin: "3px 0 0", color: "var(--ok-ink)" }}>
                      {ins.good_band_avg}
                    </p>
                  </div>
                  <div style={{ background: "var(--danger-soft)", padding: "10px 12px", borderRadius: "var(--radius-card)", border: "1px solid var(--line)" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "var(--danger)" }}>
                      {ins.bad_band_label}
                    </span>
                    <p className="font-mono" style={{ fontSize: 14, fontWeight: 700, margin: "3px 0 0", color: "var(--danger-ink)" }}>
                      {ins.bad_band_avg}
                    </p>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8, alignItems: "flex-start", background: "var(--warn-soft)", color: "var(--warn-ink)", borderRadius: "var(--radius-sm)", padding: "9px 11px" }}>
                  <TargetIcon size={15} style={{ flex: "none", marginTop: 1 }} />
                  <p style={{ fontSize: 13, fontWeight: 600, margin: 0, lineHeight: 1.35 }}>{ins.action}</p>
                </div>

                <Explainer track="personal-correlations-card.explainer" label={`Come lo so · ${ins.sample_size} corse`}>
                  {ins.finding}
                </Explainer>
              </SlideUp>
            );
          })}
        </div>
      )}

      {/* 3. Toggle recent paired days */}
      {data.paired_runs.length > 0 && (
        <SlideUp active={animate} delayMs={delayMs + 180}>
          <button data-track="personal-correlations-card.setshowruns"
            type="button"
            onClick={() => setShowRuns(!showRuns)}
            style={{
              background: "none",
              border: "none",
              padding: "4px 0",
              fontSize: 12.5,
              fontWeight: 600,
              color: "var(--sport-cali-ink)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <span>{showRuns ? "Nascondi storico corse & sonno" : `Vedi le ultime ${data.paired_runs.length} corse messe a confronto con la notte prima`}</span>
          </button>

          {showRuns && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
              {data.paired_runs.map((r, i) => (
                <div
                  key={i}
                  style={{
                    background: "var(--surface)",
                    borderRadius: "var(--radius-card)",
                    border: "var(--border-subtle)",
                    padding: "10px 14px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <span style={{ fontWeight: 600, color: "var(--ink)" }}>{r.title}</span>
                    <span style={{ color: "var(--ink-3)", marginLeft: 6 }}>{r.date}</span>
                  </div>
                  <div style={{ display: "flex", gap: 12, alignItems: "center", fontFamily: "monospace" }}>
                    {r.sleep_hours != null && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                        <MoonIcon size={11} strokeWidth={2} style={{ color: "var(--sport-cali)" }} />
                        <span>{r.sleep_hours}h</span>
                      </span>
                    )}
                    {r.hrv_ms != null && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                        <LightningIcon size={11} strokeWidth={2.2} style={{ color: "var(--ok)" }} />
                        <span>{Math.round(r.hrv_ms)}ms</span>
                      </span>
                    )}
                    <span style={{ fontWeight: 600 }}>{r.pace_formatted}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SlideUp>
      )}
    </div>
  );
}
