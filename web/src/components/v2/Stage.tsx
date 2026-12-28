"use client";

import type { ReactNode } from "react";
import { LONG_WAIT_MS, useMotionEnabled, useWaitElapsed } from "@/lib/motion";
import { RunnerAnim, type RunnerKind } from "./RunnerAnim";

export interface StageProps {
  /** Top-left context ("Passo", "Piano su misura", "Un attimo"). */
  kicker: string;
  /** Real steps of the job, in order (sync status, generation polling). */
  steps: readonly string[];
  /** Index of the step in progress. */
  step: number;
  /** Real progress 0..1, or null when the job reports none (no percentage is shown:
   * never fake progress, D5). */
  progress: number | null;
  /** avvio / import / arrivo → run, generazione / invio → walk, server → idle. */
  rig: RunnerKind;
  /** Job finished: the outro (big title + rising figure) plays. */
  done?: boolean;
  /** Outro title, one line per entry; the 2nd line is handwritten. */
  title?: readonly string[];
  /** Outro subtitle in serif italic. */
  tag?: string;
  /** Bottom-right links ("Vedi la bozza", "Interrompi"). */
  action?: ReactNode;
  /** Fill the nearest positioned ancestor instead of the viewport (dev kit, previews). */
  inline?: boolean;
  /** Time before the loading figure appears. Screens with their own wait gate can use 0. */
  figureDelayMs?: number;
}

function WaitingFigure({ rig, delayMs }: { rig: RunnerKind; delayMs: number }) {
  const elapsed = useWaitElapsed(delayMs);
  return elapsed || delayMs === 0 ? <RunnerAnim kind={rig} shadow /> : <span className="ui-stage-placeholder" aria-hidden="true" />;
}

/** The full-screen structured loader (mock-up `stage()`, D5): coloured ground, kicker and
 * step counter, the animated figure, handwritten percentage, the real step label, then on
 * `done` the title slides in and a big figure rises. Reduced motion: static figure,
 * opacity-only outro. */
export function Stage({ kicker, steps, step, progress, rig, done = false, title = [], tag, action, inline = false, figureDelayMs = LONG_WAIT_MS }: StageProps) {
  const { reduced } = useMotionEnabled();
  const index = Math.min(Math.max(step, 0), Math.max(steps.length - 1, 0));
  const pct = progress == null || !Number.isFinite(progress) ? null : Math.round(Math.min(Math.max(progress, 0), 1) * 100);
  const stepLabel = steps[index] ?? "";
  const doneLabel = [...title, tag].filter(Boolean).join(" ");
  return (
    <section className={!done && figureDelayMs > 0 ? "ui-stage ui-loading-placeholder" : "ui-stage"}
      data-done={done || undefined} data-inline={inline || undefined} data-reduced={reduced || undefined} aria-label={kicker}>
      <div className="ui-stage-col">
        <div className="ui-stage-top">
          <h1 className="ui-stage-kicker">{kicker}</h1>
          {steps.length > 1 && (
            <span>
              <b>{index + 1}</b>/{steps.length}
            </span>
          )}
        </div>
        <div className="ui-stage-rig" aria-hidden="true">
          {!done && <WaitingFigure rig={rig} delayMs={figureDelayMs} />}
        </div>
        {pct !== null && !done && (
          <div className="ui-stage-pct" role="progressbar" aria-label="Avanzamento" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct}%, ${stepLabel}`}>
            {pct}%
          </div>
        )}
        <div className="ui-stage-step" aria-hidden="true">
          {!done && stepLabel}
        </div>
        <span className="sr-only" role="status">{done ? doneLabel || "Completato" : stepLabel}</span>
        {title.length > 0 && (
          <div className="ui-stage-out" aria-hidden={!done}>
            <h2 className="ui-stage-title">
              {title.map((line, i) => (
                <span key={i} style={{ ["--i" as string]: i }}>
                  {line}
                </span>
              ))}
            </h2>
            {tag && <div className="t-ser ui-stage-tag">{tag}</div>}
            <div className="ui-stage-big">{done && <RunnerAnim kind={rig} ground={false} width="auto" />}</div>
          </div>
        )}
        {action && <div className="ui-stage-action">{action}</div>}
      </div>
    </section>
  );
}
