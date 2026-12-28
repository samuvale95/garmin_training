"use client";

import type { PlanningErrors, PlanningFields } from "@/lib/planningProfile";
import { Field } from "./Field";

interface Props {
  value: PlanningFields;
  onChange: (field: keyof PlanningFields, value: string) => void;
  today: string;
  errors?: PlanningErrors;
  disabled?: boolean;
  headingClassName: string;
}

export function PlanningProfileFields({ value, onChange, today, errors, disabled, headingClassName }: Props) {
  return (
    <section>
      <h2 className={`t-lbl ${headingClassName}`}>Corsa recente (facoltativo)</h2>
      <Field label="Minuti di corsa a settimana" inputMode="decimal" value={value.weeklyMinutes} disabled={disabled}
        onChange={(e) => onChange("weeklyMinutes", e.target.value)} error={errors?.weeklyMinutes}
        hint="Il tempo che corri in una settimana tipica." />
      <Field label="Distanza della corsa, km" inputMode="decimal" value={value.recentDistance} disabled={disabled}
        onChange={(e) => onChange("recentDistance", e.target.value)} error={errors?.recentDistance} />
      <Field label="Tempo della corsa" placeholder="45:00" value={value.recentDuration} disabled={disabled}
        onChange={(e) => onChange("recentDuration", e.target.value)} error={errors?.recentDuration}
        hint="Usa mm:ss o h:mm:ss." />
      <Field label="Data della corsa" type="date" max={today} value={value.recentDate} disabled={disabled}
        onChange={(e) => onChange("recentDate", e.target.value)} error={errors?.recentDate}
        hint="Per usare un tempo nel piano servono distanza, tempo e data di una corsa dell’ultimo anno." />
    </section>
  );
}
