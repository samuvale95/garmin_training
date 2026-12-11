"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/v2/Button";
import { Skeleton } from "@/components/v2/Skeleton";
import s from "./forma.module.css";

/** What one block of a screen knows: still loading, its data, nothing to show (and why),
 * or a failed request. Every card in Forma e corse renders from one of these, so a
 * missing endpoint answer is always said, never filled in. */
export type Section<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "empty"; reason: string }
  | { status: "error"; retry?: () => void };

export const loading = { status: "loading" } as const;
export function ready<T>(data: T): Section<T> {
  return { status: "ready", data };
}
export function empty(reason: string): Section<never> {
  return { status: "empty", reason };
}

/** Maps a TanStack query to a Section. `map` returns null when the answer carries
 * nothing drawable (then `emptyReason` is shown). */
export function fromQuery<D, T>(
  q: { data: D | undefined; isPending: boolean; isError: boolean; refetch?: () => unknown; fetchStatus?: string },
  map: (data: D) => T | null,
  emptyReason: string,
  enabled = true
): Section<T> {
  if (!enabled) return empty(emptyReason);
  if (q.isError) return { status: "error", retry: q.refetch ? () => void q.refetch!() : undefined };
  if (q.isPending) return q.fetchStatus === "idle" ? empty(emptyReason) : loading;
  if (q.data === undefined || q.data === null) return empty(emptyReason);
  const out = map(q.data);
  return out == null ? empty(emptyReason) : ready(out);
}

export function isSettled(...sections: Section<unknown>[]): boolean {
  return sections.every((x) => x.status !== "loading");
}

/** Renders a section's non-ready states inside a card; `children` draws the data. */
export function SectionBody<T>({ section, height = 120, track, children }: { section: Section<T>; height?: number; track?: string; children: (data: T) => ReactNode }) {
  if (section.status === "loading") return <Skeleton height={height} radius={14} style={{ marginTop: 10 }} />;
  if (section.status === "empty") return <p className={s.empty}>{section.reason}</p>;
  if (section.status === "error") {
    return (
      <div>
        <p className={s.empty} role="alert">Non riesco a leggere questi dati adesso.</p>
        {section.retry && (
          <Button variant="secondary" inline icon="sync" onClick={section.retry} data-track={track ? `${track}.retry` : "forma.retry"}>
            Riprova
          </Button>
        )}
      </div>
    );
  }
  return <>{children(section.data)}</>;
}
