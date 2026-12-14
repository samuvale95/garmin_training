import type { ReactNode } from "react";

export type TagTone = "neutral" | "ok" | "warn" | "brand";

/** Small status pill (mock-up `.pill`): "Centrata", "Fatta". */
export function Tag({ tone = "neutral", children }: { tone?: TagTone; children: ReactNode }) {
  return (
    <span className="ui-tag" data-tone={tone === "neutral" ? undefined : tone}>
      {children}
    </span>
  );
}
