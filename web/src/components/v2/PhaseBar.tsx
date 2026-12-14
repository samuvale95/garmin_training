export type PhaseKind = "base" | "build" | "peak" | "taper";

export interface Phase {
  kind: PhaseKind;
  /** Visible name; defaults to Base / Costruzione / Picco / Scarico. */
  name?: string;
  weeks: number;
  current?: boolean;
}

const NAMES: Record<PhaseKind, string> = { base: "Base", build: "Costruzione", peak: "Picco", taper: "Scarico" };

/** The plan's phases as proportional blocks (mock-up `.phase`, D1 phase colours). */
export function PhaseBar({ phases, label = "Fasi del piano" }: { phases: readonly Phase[]; label?: string }) {
  return (
    <ol className="ui-phases" aria-label={label}>
      {phases.map((p, i) => (
        <li key={`${p.kind}-${i}`} data-kind={p.kind} style={{ flex: p.weeks }} aria-current={p.current ? "step" : undefined}>
          {p.name ?? NAMES[p.kind]}
          <small>{p.weeks} sett.</small>
        </li>
      ))}
    </ol>
  );
}
