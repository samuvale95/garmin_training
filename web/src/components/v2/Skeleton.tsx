import type { CSSProperties } from "react";

/** Loading placeholder with a single sheen (mock-up `.sk`). Detected by the tracker's
 * loading heuristic (`.ui-sk`, see lib/tracker.ts). */
export function Skeleton({ width = "100%", height = 16, radius, style }: { width?: number | string; height?: number | string; radius?: number | string; style?: CSSProperties }) {
  return <span className="ui-sk" aria-hidden="true" style={{ width, height, borderRadius: radius, ...style }} />;
}
