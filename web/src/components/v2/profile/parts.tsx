"use client";

import type { ReactNode } from "react";
import { Button, Card, ErrorState, Skeleton } from "@/components/v2";
import s from "./profile.module.css";

/** Placeholder cards while a screen's data arrives (shared Skeleton). */
export function LoadingCards({ count = 2, height = 120 }: { count?: number; height?: number }) {
  return (
    <div aria-busy="true" aria-label="Carico">
      {Array.from({ length: count }, (_, i) => (
        <Card key={i} className={s.skCard}>
          <Skeleton width="40%" height={12} />
          <Skeleton height={height - 40} radius={14} />
        </Card>
      ))}
    </div>
  );
}

/** A query failed: what happened, and a retry. */
export function LoadError({ title, body, onRetry, track }: { title: string; body?: ReactNode; onRetry: () => void; track: string }) {
  return (
    <ErrorState
      title={title}
      body={body ?? "Controlla la connessione e riprova."}
      actions={
        <Button variant="secondary" onClick={onRetry} data-track={`${track}.retry`}>
          Riprova
        </Button>
      }
    />
  );
}

/** Card heading (mock-up `.lbl` at the top of a card). */
export function CardLabel({ children, gap = false }: { children: ReactNode; gap?: boolean }) {
  return <h2 className={`t-lbl ${s.cardLbl}${gap ? ` ${s.cardLblGap}` : ""}`}>{children}</h2>;
}

export function SaveError({ onRetry, children = "Salvataggio non riuscito." }: { onRetry: () => void; children?: ReactNode }) {
  return (
    <div className={s.retry}>
      <p className={s.alert} role="alert">{children}</p>
      <Button variant="secondary" onClick={onRetry}>Riprova</Button>
    </div>
  );
}
