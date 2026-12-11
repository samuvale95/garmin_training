import { Icon, type IconName } from "./Icon";

/** Workout label -> glyph (mock-up `GLY` map, kit.js). Also accepts the lowercase API
 * kinds (`SessionKind` in lib/sessionVisuals.ts). Unknown kinds fall back to `lento`. */
const GLYPHS: Record<string, IconName> = {
  lento: "lento",
  "corsa libera": "lento",
  fondo_lento: "lento",
  "fondo lento": "lento",
  salite: "salite",
  soglia: "soglia",
  progressivo: "progressivo",
  lungo: "lungo",
  riposo: "riposo",
  ripetute: "ripetute",
  fartlek: "fartlek",
  gara: "gara",
  forza: "forza",
  calisthenics: "forza",
  bici: "bici",
  allunghi: "allunghi",
  recupero: "recupero",
  mobilita: "mobilita",
  test: "test",
  tempo: "tempo",
};

export function glyphFor(kind: string): IconName {
  return GLYPHS[kind.trim().toLowerCase()] ?? "lento";
}

export interface WorkoutGlyphProps {
  /** Workout label ("Soglia", "Corsa libera") or API kind ("fondo_lento"). */
  kind: string;
  /** Highlights the tile for today's row. */
  today?: boolean;
  /** Accessible name; decorative by default (the row already names the workout). */
  label?: string;
}

/** 46px tile + 30px glyph at the start of Piano and Corse rows (D3). */
export function WorkoutGlyph({ kind, today = false, label }: WorkoutGlyphProps) {
  return (
    <span className="ui-gly" data-today={today || undefined} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <Icon name={glyphFor(kind)} size={28} />
    </span>
  );
}
