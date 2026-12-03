"use client";

import { useState } from "react";
import { SlideUp } from "@/components/motion/primitives";
import { RaceAnalysisCard } from "@/components/RaceAnalysisCard";
import type { CausalFinding, StreamBreakpoint, WorkoutAnalysis, WorkoutSegment } from "@/lib/types";

const CATEGORY_STYLE: Record<
  CausalFinding["category"],
  { background: string; color: string; label: string }
> = {
  sensore: { background: "var(--sport-cali-soft)", color: "var(--ink)", label: "Sensore / Strumento" },
  meccanica: { background: "var(--info-soft)", color: "var(--info-ink)", label: "Biomeccanica" },
  pacing: { background: "var(--accent-mark)", color: "var(--accent-ink)", label: "Gestione Ritmo" },
  metabolica: { background: "var(--warn-soft)", color: "var(--warn-ink)", label: "Energia & Nutrizione" },
  fisiologica: { background: "var(--surface-sunk)", color: "var(--ink-2)", label: "Recupero & Vigilia" },
  salita: { background: "var(--ok-soft)", color: "var(--ok-ink)", label: "Pendenze & Salita" },
};

export function WorkoutAnalysisSection({
  analysis,
  narrativeText,
  animate,
}: {
  analysis: WorkoutAnalysis | null | undefined;
  narrativeText?: string;
  animate: boolean;
}) {
  const [showSplits, setShowSplits] = useState(false);

  if (!analysis) return null;

  const hasAnomalies = analysis.breakpoints.length > 0;
  // With a race card above, a sensor-only event is already its heart-rate note; the
  // timeline would be the third telling of the same thing.
  const sensorOnly = analysis.breakpoints.every((b) => b.kind === "cadence_lock" || (b.kind as string) === "hr_sensor_step");
  const showTimeline = hasAnomalies && !(analysis.race_analysis && sensorOnly);
  const hasFindings = analysis.findings.length > 0;

  return (
    <div style={{ marginTop: 28, width: "100%" }}>
      {/* Section Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
        <span
          style={{
            fontSize: 12,
            fontWeight: 700,
            color: "var(--ink-3)",
          }}
        >
          Analisi Profonda & Correlazioni
        </span>
        <span className="font-mono" style={{ fontSize: 12, color: "var(--ink-3)" }}>
          secondo per secondo
        </span>
      </div>

      {/* Hero Diagnosis Card */}
      <SlideUp
        active={animate}
        delayMs={120}
        style={{
          background: "var(--ink)",
          color: "var(--bg)",
          borderRadius: "var(--radius-hero)",
          padding: 22,
          position: "relative",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              background: hasAnomalies ? "var(--accent-mark)" : "var(--ok-soft)",
              color: hasAnomalies ? "var(--accent-ink)" : "var(--ok-ink)",
              borderRadius: "var(--radius-pill)",
              padding: "3px 10px",
              fontSize: 12,
              fontWeight: 700,
              }}
          >
            {hasAnomalies ? "Punto di rottura rilevato" : "Diagnosi Esecuzione"}
          </span>
        </div>

        <p style={{ font: "600 22px/1.2 var(--font-sans)", letterSpacing: "-.02em", margin: "10px 0 0" }}>
          {analysis.headline}
        </p>

        <p style={{ fontSize: 15.5, lineHeight: 1.4, margin: "12px 0 0", color: "var(--bg)", opacity: 0.92 }}>
          {narrativeText ?? analysis.summary_deterministic}
        </p>

        {/* Quick summary strip */}
        <div
          style={{
            display: "flex",
            gap: 12,
            marginTop: 18,
            paddingTop: 14,
            borderTop: "1px solid rgba(255,255,255,0.12)",
          }}
        >
          <div style={{ flex: 1 }}>
            <span style={{ fontSize: 12, opacity: 0.65 }}>
              Passo Medio
            </span>
            <span className="font-mono" style={{ display: "block", fontSize: 16, fontWeight: 600, marginTop: 2 }}>
              {analysis.avg_pace_formatted}
            </span>
          </div>
          <div style={{ flex: 1 }}>
            <span style={{ fontSize: 12, opacity: 0.65 }}>
              Frequenza
            </span>
            <span className="font-mono" style={{ display: "block", fontSize: 16, fontWeight: 600, marginTop: 2 }}>
              {analysis.avg_hr ? `${analysis.avg_hr} bpm` : "—"}
            </span>
          </div>
          <div style={{ flex: 1 }}>
            <span style={{ fontSize: 12, opacity: 0.65 }}>
              Eventi
            </span>
            <span className="font-mono" style={{ display: "block", fontSize: 16, fontWeight: 600, marginTop: 2 }}>
              {analysis.breakpoints.length} rilevati
            </span>
          </div>
        </div>
      </SlideUp>

      {analysis.race_analysis && (
        <RaceAnalysisCard race={analysis.race_analysis} reliability={analysis.hr_reliability} animate={animate} />
      )}

      {/* Breakpoints / Chronological Events Timeline */}
      {showTimeline && (
        <div style={{ marginTop: 18 }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: "var(--ink-3)",
              display: "block",
              marginBottom: 8,
            }}
          >
            Punti di Svolta lungo il percorso
          </span>
          <WorkoutTimelineTrack breakpoints={analysis.breakpoints} segments={analysis.segments ?? []} />
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {analysis.breakpoints.map((bp, i) => (
              <BreakpointCard key={i} breakpoint={bp} animate={animate} delayMs={140 + i * 40} />
            ))}
          </div>
        </div>
      )}

      {/* Causal Findings & Coaching Actions. Under a race analysis they come after a lot
          already said, so they fold behind one line instead of another full section. */}
      {hasFindings && analysis.race_analysis && (
        <details className="ux-disclosure" style={{ marginTop: 20 }}>
          <summary data-track="analisi.findings">Perché è successo e come migliorare ({analysis.findings.length})</summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {analysis.findings.map((finding, i) => (
              <FindingDetailCard key={finding.key} finding={finding} animate={animate} delayMs={180 + i * 50} />
            ))}
          </div>
        </details>
      )}
      {hasFindings && !analysis.race_analysis && (
        <div style={{ marginTop: 20 }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: "var(--ink-3)",
              display: "block",
              marginBottom: 8,
            }}
          >
            Perché è successo & Come migliorare
          </span>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {analysis.findings.map((finding, i) => (
              <FindingDetailCard key={finding.key} finding={finding} animate={animate} delayMs={180 + i * 50} />
            ))}
          </div>
        </div>
      )}

      {/* Mechanics Evolution: Splits per 5km */}
      {/* The race analysis has its own 5 km blocks; showing these too would say it twice. */}
      {!analysis.race_analysis && analysis.segments && analysis.segments.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <button
            type="button"
            onClick={() => setShowSplits((s) => !s)}
            className="press-soft"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              width: "100%",
              background: "var(--surface)",
              border: "1px solid var(--border-subtle)",
              borderRadius: "var(--radius-card)",
              padding: "13px 16px",
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            <div>
              <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink)", display: "block" }}>
                Progressione Meccanica (Passo, Cadenza, Falcata)
              </span>
              <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
                {analysis.segments.length} blocchi analizzati
              </span>
            </div>
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)" }}>
              {showSplits ? "Nascondi" : "Mostra dati"}
            </span>
          </button>

          {showSplits && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
              {analysis.segments.map((seg, i) => (
                <SegmentRow key={i} segment={seg} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BreakpointCard({
  breakpoint,
  animate,
  delayMs,
}: {
  breakpoint: StreamBreakpoint;
  animate: boolean;
  delayMs: number;
}) {
  const min = Math.round(breakpoint.time_sec / 60);

  return (
    <SlideUp
      active={animate}
      delayMs={delayMs}
      row
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-card)",
        padding: "14px 16px",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              background: "var(--accent-mark)",
              color: "var(--accent-ink)",
              borderRadius: "var(--radius-pill)",
              padding: "2px 8px",
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            Minuto {min} · {breakpoint.distance_km} km
          </span>
          <p style={{ fontWeight: 600, fontSize: 14, margin: 0, color: "var(--ink)" }}>
            {breakpoint.headline}
          </p>
        </div>
      </div>

      <p className="font-serif-italic" style={{ fontSize: 13, color: "var(--ink-2)", margin: "8px 0 0", lineHeight: 1.4 }}>
        {breakpoint.detail}
      </p>

      {/* Snapshot before vs after */}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        {Object.entries(breakpoint.before_metrics).map(([k, v]) => (
          <div
            key={k}
            style={{
              flex: 1,
              background: "var(--surface-sunk)",
              borderRadius: "var(--radius-sm)",
              padding: "8px 10px",
            }}
          >
            <span style={{ fontSize: 12, color: "var(--ink-3)", display: "block" }}>
              Prima ({k})
            </span>
            <span className="font-mono" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink)" }}>
              {v}
            </span>
          </div>
        ))}
        {Object.entries(breakpoint.after_metrics).map(([k, v]) => (
          <div
            key={k}
            style={{
              flex: 1,
              background: "rgba(232, 93, 78, 0.12)",
              borderRadius: "var(--radius-sm)",
              padding: "8px 10px",
            }}
          >
            <span style={{ fontSize: 12, color: "var(--accent-ink)", display: "block" }}>
              Dopo ({k})
            </span>
            <span className="font-mono" style={{ fontSize: 12.5, fontWeight: 700, color: "var(--accent-ink)" }}>
              {v}
            </span>
          </div>
        ))}
      </div>
    </SlideUp>
  );
}

function FindingDetailCard({
  finding,
  animate,
  delayMs,
}: {
  finding: CausalFinding;
  animate: boolean;
  delayMs: number;
}) {
  const cat = CATEGORY_STYLE[finding.category] ?? CATEGORY_STYLE.fisiologica;

  return (
    <SlideUp
      active={animate}
      delayMs={delayMs}
      row
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-card)",
        padding: "16px 18px",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
        <p style={{ fontWeight: 700, fontSize: 15, margin: 0, color: "var(--ink)" }}>
          {finding.title}
        </p>
        <span
          style={{
            background: cat.background,
            color: cat.color,
            borderRadius: "var(--radius-pill)",
            padding: "3px 9px",
            fontSize: 12,
            fontWeight: 700,
            whiteSpace: "nowrap",
            flex: "none",
          }}
        >
          {cat.label}
        </span>
      </div>

      {/* What happened */}
      <p style={{ fontSize: 13, color: "var(--ink)", margin: "8px 0 0", lineHeight: 1.45 }}>
        <strong style={{ fontWeight: 600 }}>Cosa è successo:</strong> {finding.what_happened}
      </p>

      {/* Why it happened */}
      <p className="font-serif-italic" style={{ fontSize: 13.5, color: "var(--ink-2)", margin: "6px 0 0", lineHeight: 1.4 }}>
        <strong style={{ fontWeight: 600, fontStyle: "normal" }}>Perché:</strong> {finding.why_it_happened}
      </p>

      {/* Supporting metrics */}
      {finding.supporting_metrics && finding.supporting_metrics.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          {finding.supporting_metrics.map((sm, i) => (
            <div
              key={i}
              style={{
                background: "var(--surface-sunk)",
                borderRadius: "var(--radius-sm)",
                padding: "6px 10px",
                fontSize: 12.5,
              }}
            >
              <span style={{ color: "var(--ink-3)" }}>{sm.label}: </span>
              <strong className="font-mono" style={{ color: "var(--ink)", fontWeight: 600 }}>
                {sm.value}
              </strong>
            </div>
          ))}
        </div>
      )}

      {/* Action / How to improve */}
      {finding.how_to_improve && (
        <div
          style={{
            background: "var(--surface-sunk)",
            borderRadius: "var(--radius-sm)",
            padding: "11px 13px",
            marginTop: 12,
          }}
        >
          <span
            style={{
              display: "block",
              fontSize: 12,
              fontWeight: 700,
              color: "var(--ink-3)",
              marginBottom: 3,
            }}
          >
            Cosa fare nella prossima uscita
          </span>
          <p style={{ fontSize: 13, color: "var(--ink)", margin: 0, lineHeight: 1.4 }}>
            {finding.how_to_improve}
          </p>
        </div>
      )}
    </SlideUp>
  );
}

function SegmentRow({ segment }: { segment: WorkoutSegment }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        background: "var(--surface)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-control)",
        padding: "10px 14px",
        fontSize: 12,
      }}
    >
      <div style={{ width: 75 }}>
        <span style={{ fontWeight: 700, color: "var(--ink)" }}>{segment.label}</span>
      </div>

      <div style={{ flex: 1, display: "flex", justifyContent: "space-around", gap: 8 }}>
        <div style={{ textAlign: "center" }}>
          <span style={{ fontSize: 12, color: "var(--ink-3)", display: "block" }}>Passo</span>
          <span className="font-mono" style={{ fontWeight: 600 }}>{segment.avg_pace_formatted}</span>
        </div>

        <div style={{ textAlign: "center" }}>
          <span style={{ fontSize: 12, color: "var(--ink-3)", display: "block" }}>FC</span>
          <span className="font-mono" style={{ fontWeight: 600 }}>{segment.avg_hr ? `${segment.avg_hr} bpm` : "—"}</span>
        </div>

        <div style={{ textAlign: "center" }}>
          <span style={{ fontSize: 12, color: "var(--ink-3)", display: "block" }}>Cadenza</span>
          <span className="font-mono" style={{ fontWeight: 600 }}>{segment.avg_cadence ? `${segment.avg_cadence} spm` : "—"}</span>
        </div>

        <div style={{ textAlign: "center" }}>
          <span style={{ fontSize: 12, color: "var(--ink-3)", display: "block" }}>Falcata</span>
          <span className="font-mono" style={{ fontWeight: 600 }}>{segment.avg_stride_m ? `${segment.avg_stride_m} m` : "—"}</span>
        </div>
      </div>
    </div>
  );
}

function WorkoutTimelineTrack({
  breakpoints,
  segments,
}: {
  breakpoints: StreamBreakpoint[];
  segments: WorkoutSegment[];
}) {
  const lastSegmentEndKm = segments[segments.length - 1]?.end_km ?? 0;
  const maxBreakpointSec = Math.max(...breakpoints.map((b) => b.time_sec), 0);
  const maxSec = Math.max(maxBreakpointSec, lastSegmentEndKm * 320, 3600);
  const totalMin = Math.round(maxSec / 60);

  return (
    <div
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-card)",
        padding: "14px 16px 12px",
        marginBottom: 10,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-3)" }}>
          Mappa temporale della seduta
        </span>
        <span className="font-mono" style={{ fontSize: 12, color: "var(--ink-3)" }}>
          0&apos; → {totalMin}&apos;
        </span>
      </div>

      <div style={{ position: "relative", height: 28, display: "flex", alignItems: "center" }}>
        {/* Track Line */}
        <div style={{ position: "absolute", left: 0, right: 0, height: 6, borderRadius: 3, background: "var(--surface-sunk)" }} />

        {/* Stable Green Base */}
        <div
          style={{
            position: "absolute",
            left: 0,
            width: `${Math.min(100, Math.max(5, ((breakpoints[0]?.time_sec ?? maxSec) / maxSec) * 100))}%`,
            height: 6,
            borderRadius: 3,
            background: "var(--ok-soft)",
          }}
        />

        {/* Breakpoints markers */}
        {breakpoints.map((bp, idx) => {
          const pct = Math.min(95, Math.max(5, (bp.time_sec / maxSec) * 100));
          const min = Math.round(bp.time_sec / 60);
          return (
            <div
              key={idx}
              style={{
                position: "absolute",
                left: `${pct}%`,
                transform: "translateX(-50%)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                cursor: "pointer",
              }}
              title={`${bp.headline} (${min}' · ${bp.distance_km} km)`}
            >
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  fontFamily: "var(--font-sans)",
                  background: "var(--accent-mark)",
                  color: "var(--accent-ink)",
                  padding: "1px 5px",
                  borderRadius: 6,
                  whiteSpace: "nowrap",
                  marginBottom: 2,
                }}
              >
                {min}&apos;
              </span>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: "var(--accent)",
                  border: "2px solid var(--surface)",
                  boxShadow: "0 0 5px rgba(232, 93, 78, 0.4)",
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
