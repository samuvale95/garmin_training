"use client";

import { Button, Card, Fiato, LineArt, Row, ScreenHeader, Skeleton, Stage, Switch } from "@/components/v2";
import s from "./piano.module.css";

export interface DiffRow {
  kind: "add" | "change" | "delete" | "keep";
  count: number;
  sub?: string;
  href?: string;
}

const DIFF_META = {
  add: { icon: "plus", label: "Aggiungo" },
  change: { icon: "edit", label: "Cambio" },
  delete: { icon: "trash", label: "Cancello" },
  keep: { icon: "check", label: "Restano" },
} as const;

function sedute(n: number) {
  return `${n} ${n === 1 ? "seduta" : "sedute"}`;
}

export interface DiffViewProps {
  intro: string;
  rows: DiffRow[] | null;
  notes?: string[];
  error: string | null;
  onRetry?: () => void;
  busy: boolean;
  canWrite: boolean;
  blockedReason?: string;
  writeLabel?: string;
  onWrite: () => void;
  back: string;
  ack?: { label: string; checked: boolean; onChange: (v: boolean) => void } | null;
}

/** `invio_diff`: what I add, change and delete on the watch calendar, before writing. */
export function DiffView({ intro, rows, notes = [], error, onRetry, busy, canWrite, blockedReason, writeLabel = "Scrivi sull'orologio", onWrite, back, ack }: DiffViewProps) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="Confronto con l'orologio" back={back} />
      <div className={s.pad}>
        <p className={s.muted}>{intro}</p>
      </div>
      {rows == null && !error ? (
        <div className={s.pad} style={{ marginTop: 12 }} aria-busy="true">
          <Skeleton height={168} radius={26} />
        </div>
      ) : rows && rows.length > 0 ? (
        <Card variant="flat">
          {rows.map((r) => (
            <Row key={r.kind} icon={DIFF_META[r.kind].icon} label={DIFF_META[r.kind].label} sub={r.sub} value={sedute(r.count)} href={r.href} data-track={`diff.${r.kind}`} />
          ))}
        </Card>
      ) : null}
      {notes.map((n, i) => (
        <p key={i} className={s.note}>
          {n}
        </p>
      ))}
      {ack && (
        <Card variant="flat">
          <Row label={ack.label} chevron={false} trailing={<Switch checked={ack.checked} onChange={ack.onChange} label={ack.label} data-track="diff.ack" />} />
        </Card>
      )}
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      <div className="ui-cta">
        {error && onRetry ? (
          <Button variant="secondary" icon="sync" onClick={onRetry} data-track="diff.retry">
            Riprova
          </Button>
        ) : (
          <Button onClick={onWrite} busy={busy} busyLabel="Avvio…" disabled={!canWrite} disabledReason={blockedReason ?? "niente_da_scrivere"} data-track="diff.write">
            {writeLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

export interface DeletionItem {
  id: string;
  label: string;
  sub: string;
  on: boolean;
  /** Read-only when the deletion cannot be skipped (a replaced program). */
  locked?: boolean;
}

/** `cancellazioni`: irreversible on the watch, so one by one. */
export function DeletionsView({ items, intro, onToggle, onConfirm, back }: { items: DeletionItem[]; intro: string; onToggle: (id: string, on: boolean) => void; onConfirm: () => void; back: string }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="Da cancellare" back={back} />
      <div className={s.pad}>
        <p className={s.muted}>{intro}</p>
      </div>
      {items.length === 0 ? (
        <p className={s.note}>Niente da cancellare.</p>
      ) : (
        <div className={s.pad} style={{ marginTop: 8 }}>
          {items.map((it) => (
            <Row key={it.id} label={it.label} sub={it.sub} chevron={false} trailing={it.locked ? undefined : <Switch checked={it.on} onChange={(v) => onToggle(it.id, v)} label={`Cancella ${it.label}`} data-track="deletions.toggle" />} />
          ))}
        </div>
      )}
      <div className="ui-cta">
        <Button onClick={onConfirm} data-track="deletions.confirm">
          Conferma
        </Button>
      </div>
    </div>
  );
}

export interface PushStageProps {
  steps: string[];
  step: number;
  progress: number | null;
  onStop?: () => void;
  stopping?: boolean;
  onClose: () => void;
}

/** `invio_progress`: the walking loader on the real write (sync job or automatic push). */
export function PushStage({ steps, step, progress, onStop, stopping, onClose }: PushStageProps) {
  return (
    <Stage
      kicker="Scrivo sull'orologio"
      steps={steps}
      step={step}
      progress={progress}
      rig="walk"
      action={
        <div className={s.stageLinks}>
          {onStop && (
            <button type="button" className={s.stageLink} onClick={onStop} aria-disabled={stopping || undefined} data-track="push.stop">
              {stopping ? "Interrompo…" : "Interrompi"}
            </button>
          )}
          <button type="button" className={s.stageLink} onClick={onClose} data-track="push.close">
            Chiudi, continuo io
          </button>
        </div>
      }
    />
  );
}

/** `invio_ok`. */
export function PushOkView({ written, firstDay, failed, onRetry }: { written: number; firstDay: string | null; failed: number; onRetry?: () => void }) {
  return (
    <div className={s.screen} style={{ minHeight: "100dvh" }}>
      <div className={s.center}>
        <Fiato mood={failed ? "perplesso" : "festa"} size={200} />
        <h1 className={s.title}>{failed ? "Quasi tutto sull'orologio" : "Tutto sull'orologio"}</h1>
        <p className={s.muted}>
          {written === 0 && !failed ? "Era già tutto sul calendario." : `${written} ${written === 1 ? "seduta scritta" : "sedute scritte"}.`}
          {firstDay ? ` La prima è ${firstDay}.` : ""}
          {failed ? ` ${failed} non ${failed === 1 ? "è andata" : "sono andate"}: riprovo quando vuoi.` : ""}
        </p>
      </div>
      <div className="ui-cta">
        {failed > 0 && onRetry && (
          <Button variant="secondary" icon="sync" onClick={onRetry} data-track="push-ok.retry">
            Riprova le mancanti
          </Button>
        )}
        <Button href="/today" data-track="push-ok.today">
          Vai a Oggi
        </Button>
      </div>
    </div>
  );
}

/** `rate_limit`: the watch service stopped us; the plan is safe. */
export function RateLimitView({ retryIn, written, authFailed }: { retryIn: string | null; written: number | null; authFailed: boolean }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="" back="/week" />
      <div className={s.pad}>
        <div className={s.artSlot}>
          <LineArt name="garmin" size={110} />
        </div>
        <h2 className={s.title}>Troppi accessi, ci hanno fermato</h2>
        <p className={s.muted}>
          {authFailed ? "Gli ultimi accessi all'account dell'orologio non sono riusciti, così aspetto prima di riprovare." : "Troppi accessi in poco tempo."} Il piano è al sicuro
          {written != null && written > 0 ? ` e le ${written} sedute già scritte restano sul calendario.` : " e le sedute già scritte restano sul calendario."}
        </p>
      </div>
      <Card variant="flat">
        <Row icon="sync" label="Riprovo da solo" value={retryIn ?? "appena possibile"} chevron={false} />
        <Row icon="lock" label="Nuova password dell'account" value="Se l'hai cambiata" href="/connect-garmin" data-track="rate-limit.password" />
      </Card>
    </div>
  );
}
