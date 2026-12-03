"use client";

import { useState } from "react";
import { SlideUp } from "@/components/motion/primitives";
import type { ZoneRecalibrationData } from "@/lib/types";

interface ZoneRecalibrationCardProps {
  data: ZoneRecalibrationData;
  animate?: boolean;
  delayMs?: number;
}

const ZONE_COLORS: Record<number, string> = {
  1: "var(--info)",
  2: "var(--ok)",
  3: "var(--warn)",
  4: "var(--accent)",
  5: "var(--danger)",
};

export function ZoneRecalibrationCard({ data, animate = true, delayMs = 0 }: ZoneRecalibrationCardProps) {
  const [showTable, setShowTable] = useState(false);
  const isUnknown = data.status === "dati_insufficienti";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* 1. Main Threshold Card */}
      <SlideUp
        active={animate}
        delayMs={delayMs}
        style={{
          background: "var(--surface)",
          borderRadius: "var(--radius-hero)",
          padding: 20,
          border: "1px solid rgba(34, 34, 34, 0.06)",
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 12 }}>
          <p
            style={{
              fontSize: 12,
              fontWeight: 700,
              margin: 0,
              color: "var(--ink-3)",
            }}
          >
            Soglia & Ricalibrazione Zone
          </p>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              padding: "3px 10px",
              borderRadius: "var(--radius-pill)",
              background: data.status_color.startsWith("var") ? data.status_color : data.status_color,
              color: "var(--ink-inverse)",
            }}
          >
            {data.status_label}
          </span>
        </div>

        {/* Big numbers row */}
        {!isUnknown && data.estimated_lthr ? (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, margin: "14px 0" }}>
            {/* LTHR Card */}
            <div style={{ background: "var(--warn-soft)", padding: 14, borderRadius: "var(--radius-card)" }}>
              <span style={{ fontSize: 12, color: "var(--warn)", fontWeight: 700 }}>
                Soglia FC (LTHR)
              </span>
              <div style={{ display: "flex", alignItems: "baseline", gap: 6, margin: "4px 0 2px" }}>
                <p className="font-mono" style={{ fontSize: 28, fontWeight: 800, margin: 0, color: "var(--warn-ink)" }}>
                  {data.estimated_lthr}
                </p>
                <span style={{ fontSize: 13, color: "var(--warn-ink)", fontWeight: 600 }}>bpm</span>
              </div>
              <span style={{ fontSize: 12, color: "var(--ink-3)" }}>
                {data.diff_lthr_bpm != null
                  ? `${data.diff_lthr_bpm >= 0 ? "+" : ""}${data.diff_lthr_bpm} bpm rispetto a Garmin`
                  : "stima su corse recenti"}
              </span>
            </div>

            {/* Threshold Pace Card */}
            <div style={{ background: "var(--info-soft)", padding: 14, borderRadius: "var(--radius-card)" }}>
              <span style={{ fontSize: 12, color: "var(--info)", fontWeight: 700 }}>
                Passo Soglia
              </span>
              <p className="font-mono" style={{ fontSize: 28, fontWeight: 800, margin: "4px 0 2px", color: "var(--info-ink)" }}>
                {data.estimated_threshold_pace_formatted}
              </p>
              <span style={{ fontSize: 12, color: "var(--ink-3)" }}>
                ritmo anaerobico sostenibile
              </span>
            </div>
          </div>
        ) : (
          <div style={{ margin: "14px 0" }}>
            <p style={{ fontSize: 16, fontWeight: 700, margin: "0 0 6px", color: "var(--ink)" }}>
              {data.headline}
            </p>
            <p className="font-serif-italic" style={{ fontSize: 13.5, color: "var(--ink-2)", margin: 0, lineHeight: 1.45 }}>
              {data.summary}
            </p>
          </div>
        )}

        {/* Advice line */}
        <p className="font-serif-italic" style={{ fontSize: 13.5, color: "var(--ink-2)", margin: "8px 0 0", lineHeight: 1.45 }}>
          {data.advice}
        </p>

        {/* Supporting activities */}
        {data.supporting_workouts.length > 0 && (
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid rgba(34, 34, 34, 0.06)" }}>
            <p style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-3)", margin: "0 0 6px" }}>
              Sedute che hanno evidenziato la soglia:
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {data.supporting_workouts.map((w) => (
                <div key={w.activity_id} style={{ fontSize: 12, color: "var(--ink-2)" }}>
                  • <strong>{w.title}</strong> ({w.distance_km} km a {w.avg_pace_formatted}, {w.avg_hr} bpm medi) il {w.date}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Toggle 5-Zone breakdown table */}
        {data.zones.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <button data-track="zone-recalibration-card.setshowtable"
              type="button"
              onClick={() => setShowTable(!showTable)}
              style={{
                background: "var(--ink)",
                color: "var(--ink-inverse)",
                border: "none",
                borderRadius: "var(--radius-pill)",
                padding: "8px 16px",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {showTable ? "Nascondi tabella 5 zone" : "Mostra tabella 5 zone (Passo & FC)"}
            </button>
          </div>
        )}
      </SlideUp>

      {/* 2. 5-Zones Detailed Table */}
      {showTable && data.zones.length > 0 && (
        <SlideUp
          active={animate}
          delayMs={delayMs + 60}
          style={{
            background: "var(--surface)",
            borderRadius: "var(--radius-hero)",
            padding: 16,
            border: "1px solid rgba(34, 34, 34, 0.06)",
          }}
        >
          <p style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-3)", margin: "0 0 10px" }}>
            Le tue 5 zone ricalibrate
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {data.zones.map((z) => {
              const color = ZONE_COLORS[z.zone_number] ?? "var(--ink-3)";
              return (
                <div
                  key={z.zone_number}
                  style={{
                    background: "var(--surface-2)",
                    borderRadius: "var(--radius-card)",
                    padding: "10px 14px",
                    border: "var(--border-subtle)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13, color: "var(--ink)" }}>
                      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: color, flex: "none" }} />
                      {z.name}
                    </span>
                    <div style={{ display: "flex", gap: 12, fontSize: 12 }}>
                      <span className="font-mono" style={{ fontWeight: 600, color: "var(--ink)" }}>
                        {z.hr_range_formatted}
                      </span>
                      <span className="font-mono" style={{ fontWeight: 600, color: "var(--ink-2)" }}>
                        {z.pace_range_formatted}
                      </span>
                    </div>
                  </div>
                  <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "4px 0 0" }}>
                    {z.description}
                  </p>
                </div>
              );
            })}
          </div>
        </SlideUp>
      )}
    </div>
  );
}
