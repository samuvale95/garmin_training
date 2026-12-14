import type { CSSProperties, ReactNode } from "react";

export interface StatProps {
  /** The number, already formatted (Italian decimals: "10,9"). */
  value: ReactNode;
  /** Unit after the number, smaller ("km", "bpm"). */
  unit?: string;
  label: string;
  size?: "md" | "lg";
}

/** Big tabular number + unit + uppercase label (mock-up `metric()`). */
export function Stat({ value, unit, label, size = "md" }: StatProps) {
  return (
    <div className="ui-stat" data-size={size === "lg" ? "lg" : undefined}>
      <div className="t-num">
        {value}
        {unit && <small>{unit}</small>}
      </div>
      <div className="t-lbl">{label}</div>
    </div>
  );
}

/** A row of stats split by hairlines (mock-up `.split3`). */
export function StatGroup({ children, columns = 3 }: { children: ReactNode; columns?: number }) {
  return (
    <div className="ui-stats" style={{ ["--n" as string]: columns } as CSSProperties}>
      {children}
    </div>
  );
}
