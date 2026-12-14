import type { CSSProperties } from "react";

/** The hand-drawn line art in `public/la/` (D4). */
export const LINE_ART_NAMES = [
  "arrivo",
  "avvio",
  "calendario",
  "cibo",
  "errore",
  "gara",
  "garmin",
  "generazione",
  "import",
  "indoor",
  "offline",
  "riposo",
  "salite",
  "saltata",
  "scarpe",
  "server",
  "sonno",
  "vuoto",
] as const;

export type LineArtName = (typeof LINE_ART_NAMES)[number];

export interface LineArtProps {
  name: LineArtName;
  /** Width (px number or any CSS length). Square box. Default 200. */
  size?: number | string;
  /** Accessible description. Without it the drawing is decorative. */
  label?: string;
  /** Accent dot [left %, top %, width %] in the stage-dot colour. */
  dot?: readonly [number, number, number];
  /** Draw-in once on mount (clip reveal + three accent strokes). Static under reduced motion. */
  reveal?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** Line art as a CSS mask in `currentColor` (defaults to --ink), with the three accent
 * strokes of the mock-up's `la()`. */
export function LineArt({ name, size = 200, label, dot, reveal = false, className, style }: LineArtProps) {
  return (
    <span
      className={className ? `ui-la ${className}` : "ui-la"}
      style={{ width: typeof size === "number" ? `${size}px` : size, ...style }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-reveal={reveal || undefined}
    >
      {dot && <i className="ui-la-dot" style={{ left: `${dot[0]}%`, top: `${dot[1]}%`, width: `${dot[2]}%` }} />}
      <i className="ui-la-ink" style={{ ["--src" as string]: `url(/la/${name}.svg)` }} />
      <svg className="ui-la-acc" viewBox="0 0 100 100" aria-hidden="true">
        <path pathLength={1} d="M84 12l7-8" />
        <path pathLength={1} d="M89 24l10-2" />
        <path pathLength={1} d="M12 88l-8 5" />
      </svg>
    </span>
  );
}
