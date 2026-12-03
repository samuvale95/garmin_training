"use client";

import { SlideUp } from "@/components/motion/primitives";
import type { GoalFit } from "@/lib/types";

/** "Il piano che hai già" — the sessions written before the race was named, read
 * against it.
 *
 * This is the answer to the question a runner asks the second they set a goal: *do the
 * workouts I already have go there?* Nothing is re-imported and nothing is rewritten;
 * the plan is simply read again with a date and a distance to compare it to.
 */

const ALIGNMENT_STYLE: Record<string, { background: string; color: string; overline: string }> = {
  "in linea": { background: "var(--ok-soft)", color: "var(--ok-ink)", overline: "il piano ci porta" },
  "da guardare": { background: "var(--warn-soft)", color: "var(--warn-ink)", overline: "ci sta, con qualche se" },
  "non arriva": { background: "var(--accent-mark)", color: "var(--accent-ink)", overline: "il piano si ferma prima" },
  "non valutabile": { background: "var(--surface-sunk)", color: "var(--ink-2)", overline: "quello che riesco a vedere" },
};

const SEVERITY_STYLE: Record<string, { background: string; color: string; label: string }> = {
  ok: { background: "var(--ok-soft)", color: "var(--ok-ink)", label: "ok" },
  attenzione: { background: "var(--danger-soft)", color: "var(--danger-ink)", label: "da guardare" },
  sconosciuto: { background: "var(--surface-sunk)", color: "var(--ink-2)", label: "non lo so" },
};

function formatKm(km: number): string {
  return `${Math.round(km)} km`;
}

export function GoalFitBlock({ fit, narrative, animate, delayMs = 0 }: { fit: GoalFit; narrative?: string; animate: boolean; delayMs?: number }) {
  const style = ALIGNMENT_STYLE[fit.alignment] ?? ALIGNMENT_STYLE["non valutabile"];

  return (
    <>
      <SlideUp
        active={animate}
        delayMs={delayMs}
        style={{ background: style.background, color: style.color, borderRadius: "var(--radius-hero)", padding: 20, marginTop: 12 }}
      >
        <p className="font-mono" style={{ fontSize: 12, opacity: 0.75, margin: 0 }}>
          {style.overline}
        </p>
        <p style={{ font: "600 19px/1.25 var(--font-sans)", letterSpacing: "-.01em", margin: "8px 0 0" }}>{fit.headline}</p>
        <p className="font-serif-italic" style={{ fontSize: 15, lineHeight: 1.35, margin: "8px 0 0", color: style.color ?? "var(--bg)", opacity: 0.95 }}>
          {narrative ?? "Ho riletto le sedute che hai già, da oggi alla gara."}
        </p>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px", marginTop: 14 }}>
          <span className="font-mono" style={{ fontSize: 12, opacity: 0.8 }}>
            {fit.sessions_ahead} sedute
          </span>
          <span className="font-mono" style={{ fontSize: 12, opacity: 0.8 }}>
            {fit.weeks_covered} settimane
          </span>
          {fit.longest_run_km != null && (
            <span className="font-mono" style={{ fontSize: 12, opacity: 0.8 }}>
              lungo max {formatKm(fit.longest_run_km)}
            </span>
          )}
          {fit.peak_week_km != null && (
            <span className="font-mono" style={{ fontSize: 12, opacity: 0.8 }}>
              picco {formatKm(fit.peak_week_km)}
            </span>
          )}
        </div>
      </SlideUp>

      {fit.observations.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
          {fit.observations.map((observation, i) => {
            const severity = SEVERITY_STYLE[observation.severity] ?? SEVERITY_STYLE.sconosciuto;
            return (
              <SlideUp
                key={observation.key}
                active={animate}
                delayMs={delayMs + 80 + i * 50}
                row
                style={{ background: "var(--surface)", borderRadius: "var(--radius-control)", padding: "13px 16px" }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <p style={{ fontWeight: 600, fontSize: 14.5, margin: 0 }}>{observation.label}</p>
                  <span style={{ background: severity.background, color: severity.color, borderRadius: "var(--radius-pill)", padding: "3px 10px", fontSize: 12, fontWeight: 700, flex: "none" }}>
                    {severity.label}
                  </span>
                </div>
                <p className="font-mono" style={{ fontSize: 12.5, color: "var(--ink-3)", margin: "5px 0 0", lineHeight: 1.4 }}>
                  {observation.detail}
                </p>
              </SlideUp>
            );
          })}
        </div>
      )}
    </>
  );
}
