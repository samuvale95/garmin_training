"use client";

import { RunnerAnim, type RunnerKind } from "@/components/v2/RunnerAnim";
import s from "./today.module.css";

/** La figura nel suo riquadro. Tutte le pose che può prendere stanno sovrapposte (così
 * sono già caricate) e se ne vede una sola: il cambio è una dissolvenza breve. Ogni posa è
 * ritagliata dal proprio riquadro, quindi non può finire sopra testi o numeri. */
export function Figure({ rest, poses = [], pose = null }: { rest: RunnerKind; poses?: readonly RunnerKind[]; pose?: RunnerKind | null }) {
  const current = pose ?? rest;
  const layers = [...new Set<RunnerKind>([rest, ...poses])];
  return (
    <div className={s.figure} data-pose={current} aria-hidden="true">
      {layers.map((kind) => (
        <span key={kind} className={s.pose} data-on={kind === current || undefined}>
          <RunnerAnim kind={kind} ground={false} />
        </span>
      ))}
    </div>
  );
}
