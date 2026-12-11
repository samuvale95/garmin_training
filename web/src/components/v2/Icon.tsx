import type { CSSProperties } from "react";

/** Every icon name in `public/ic/` (D3). Names are the only API: the hand-drawn set may be
 * swapped later with the same file names, so no screen references an SVG path directly. */
export const ICON_NAMES = [
  "alert",
  "allunghi",
  "back",
  "bed",
  "bell",
  "bici",
  "bolt",
  "camera",
  "check",
  "chev",
  "close",
  "crono",
  "download",
  "drop",
  "dumbbell",
  "edit",
  "eye",
  "fartlek",
  "file",
  "flag",
  "food",
  "footprint",
  "forma",
  "forza",
  "gara",
  "gear",
  "globe",
  "heart",
  "help",
  "hill",
  "home",
  "lento",
  "link",
  "lock",
  "logout",
  "lungo",
  "mic",
  "mobilita",
  "moon",
  "move",
  "oggi",
  "piano",
  "plus",
  "progressivo",
  "recupero",
  "ripetute",
  "riposo",
  "ruler",
  "salite",
  "scale",
  "send",
  "share",
  "shield",
  "shoe",
  "sliders",
  "soglia",
  "spark",
  "sync",
  "tempo",
  "test",
  "trash",
  "user",
  "watch",
  "wifi",
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export interface IconProps {
  name: IconName;
  /** Optical size in px (the mask box is size + 2, as in the mock-up). Default 22. */
  size?: number;
  /** Accessible name. Without it the icon is decorative (aria-hidden). */
  label?: string;
  className?: string;
  style?: CSSProperties;
}

/** A CSS-mask icon painted in `currentColor`. */
export function Icon({ name, size = 22, label, className, style }: IconProps) {
  const box = size + 2;
  return (
    <i
      className={className ? `ui-ic ${className}` : "ui-ic"}
      style={{ ["--src" as string]: `url(/ic/${name}.svg)`, width: box, height: box, ...style }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}
