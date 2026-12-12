"use client";

import type { ReactNode } from "react";
import { Button, Card, Fiato, Icon, ScreenHeader, Segmented, Sheet, Stat, StatGroup } from "@/components/v2";
import { dis } from "@/lib/disabled";
import { Lbl, Quota, Relief } from "./bits";
import { minutesLabel, weekdayName, type Segment } from "./sessionInfo";
import s from "./piano.module.css";

export interface DayDetailViewProps {
  /** "Venerdì 15". */
  title: string;
  /** "Settimana 6". */
  sub?: string;
  kicker: string;
  heroLines: [string, string];
  minutes: number;
  km: number | null;
  finalPace: string | null;
  segments: Segment[];
  /** Live watch workouts carry no steps: say where the detail is. */
  noSteps?: boolean;
  detailHref: string | null;
  onMove?: () => void;
  extra?: ReactNode;
}

/** `giorno`: a planned session, hero + numbers + profile + phases, "Sposta o adatta". */
export function DayDetailView({ title, sub, kicker, heroLines, minutes, km, finalPace, segments, noSteps, detailHref, onMove, extra }: DayDetailViewProps) {
  return (
    <div className={s.screen}>
      <ScreenHeader title={title} sub={sub} back="/week" />
      <Card>
        <div className="t-lbl">{kicker}</div>
        <h2 className={s.heroTitle}>
          <span>{heroLines[0]}</span>
          {heroLines[1] && <span>{heroLines[1]}</span>}
        </h2>
        <div className={s.mt}>
          <StatGroup>
            <Stat value={minutesLabel(minutes)} label="durata" />
            <Stat value={km != null && km > 0 ? km.toLocaleString("it-IT", { maximumFractionDigits: 1 }) : "–"} label="km" />
            <Stat value={finalPace ?? "–"} label="finale" />
          </StatGroup>
        </div>
        {segments.length > 0 && (
          <div className={s.mt}>
            <Relief segments={segments} />
          </div>
        )}
      </Card>
      {segments.length > 0 && (
        <Card variant="flat" aria-label="Fasi della seduta">
          {segments.map((seg, i) => (
            <div key={i} className={s.segRow}>
              <span className={s.rl}>
                <span>{seg.label}</span>
                <small>{minutesLabel(seg.minutes)}</small>
              </span>
              <b>{seg.paceLabel ?? "libero"}</b>
            </div>
          ))}
        </Card>
      )}
      {noSteps && <p className={s.note}>Questa seduta arriva dal calendario dell&apos;orologio: le fasi sono nei dettagli.</p>}
      {extra}
      <div className="ui-cta">
        {onMove && (
          <Button variant="secondary" onClick={onMove} data-track="day.move-open">
            Sposta o adatta
          </Button>
        )}
        {detailHref && (
          <Button variant="ghost" href={detailHref} data-track="day.details">
            Tutti i dettagli
          </Button>
        )}
      </div>
    </div>
  );
}

export interface MissedViewProps {
  title: string;
  sub: string;
  sessionTitle: string;
  /** The suggested day, or null when the next seven days are all taken. */
  recover: { key: string; free: boolean; warning: string | null } | null;
  busy: boolean;
  error?: string | null;
  onRecover: () => void;
  onLeave: () => void;
  onPick: () => void;
}

/** `giorno_saltato`: a past session not done. The safer road first. */
export function MissedView({ title, sub, sessionTitle, recover, busy, error, onRecover, onLeave, onPick }: MissedViewProps) {
  const day = recover ? weekdayName(recover.key) : null;
  return (
    <div className={s.screen}>
      <ScreenHeader title={title} sub={sub} back="/week" />
      <div className={s.pad}>
        <div className={s.artSlot}>
          <Fiato mood="perplesso" size={130} />
        </div>
        <h2 className={s.title}>{sessionTitle}</h2>
        <p className={s.muted}>Saltata. Nessun problema: ti propongo due strade.</p>
      </div>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      {recover && day ? (
        <Card variant={recover.warning ? "warn" : "ok"}>
          <div className={`${s.b15} ${recover.warning ? "" : s.okText}`}>Recuperala {day}</div>
          <p className={s.tiny} style={{ margin: "4px 0 12px" }}>
            {recover.warning ?? (recover.free ? "Al posto del riposo. Nessun conflitto con le sedute vicine." : "Nessun conflitto con le sedute vicine.")}
          </p>
          <Button onClick={onRecover} busy={busy} busyLabel="Sposto…" data-track="missed.recover">
            Recupera {day}
          </Button>
          <Button variant="ghost" onClick={onPick} data-track="missed.pick-day">
            Scegli un altro giorno
          </Button>
        </Card>
      ) : (
        <Card>
          <div className={s.b15}>Recuperala un altro giorno</div>
          <p className={s.tiny} style={{ margin: "4px 0 12px" }}>
            I prossimi sette giorni sono già pieni: scegli tu dove metterla.
          </p>
          <Button onClick={onPick} data-track="missed.pick-day">
            Scegli il giorno
          </Button>
        </Card>
      )}
      <Card>
        <div className={s.b15}>Lasciala andare</div>
        <p className={s.tiny} style={{ margin: "4px 0 12px" }}>
          Una seduta su cinque non cambia la tua forma.
        </p>
        <Button variant="secondary" onClick={onLeave} data-track="missed.leave">
          Lascia stare
        </Button>
      </Card>
    </div>
  );
}

export interface StripDay {
  key: string;
  /** "L". */
  initial: string;
  day: number;
  busy: boolean;
  disabled: boolean;
}

export interface MoveSheetProps {
  open: boolean;
  onClose: () => void;
  mode: "sposta" | "adatta";
  onMode: (m: "sposta" | "adatta") => void;
  strip: StripDay[];
  fromKey: string;
  picked: string | null;
  onPick: (key: string) => void;
  check: { state: "idle" | "checking" | "ok" | "warn" | "error"; message?: string };
  moving: boolean;
  onConfirm: () => void;
  /** AI edits left this week, null while unknown. */
  edits: { left: number; limit: number; when: string } | null;
  adaptHref: string | null;
}

/** "Sposta o adatta" for a Piano day. Sposta: the 7-day strip with the conflict check
 * before moving. Adatta: the variants live in the session detail; the allowance is shown. */
export function MoveSheet({ open, onClose, mode, onMode, strip, fromKey, picked, onPick, check, moving, onConfirm, edits, adaptHref }: MoveSheetProps) {
  const pickedName = picked ? weekdayName(picked) : null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Sposta o adatta"
      track="move-sheet"
      footer={
        mode === "sposta" ? (
          <Button onClick={onConfirm} busy={moving} busyLabel="Sposto…" disabled={!picked || check.state === "checking"} disabledReason="scegli_un_giorno" data-track="move-sheet.confirm">
            {pickedName ? `Sposta a ${pickedName}` : "Scegli un giorno"}
          </Button>
        ) : adaptHref ? (
          <Button href={adaptHref} data-track="move-sheet.adapt">
            Apri le varianti della seduta
          </Button>
        ) : undefined
      }
    >
      <Segmented
        label="Modalità"
        value={mode}
        onChange={onMode}
        track="move-sheet.mode"
        options={[
          { value: "sposta", label: "Sposta giorno" },
          { value: "adatta", label: "Adatta seduta" },
        ]}
      />
      {mode === "sposta" ? (
        <>
          <div className={`${s.week7} ${s.mt}`} role="group" aria-label="Nuovo giorno">
            {strip.map((d) => (
              <button
                key={d.key}
                type="button"
                aria-pressed={picked === d.key}
                aria-label={`${weekdayName(d.key)} ${d.day}${d.busy ? ", c'è già una seduta" : ""}${d.key === fromKey ? ", giorno attuale" : d.disabled ? ", non disponibile" : ""}`}
                data-cur={d.key === fromKey || undefined}
                data-busy={d.busy || undefined}
                data-track="move-sheet.day"
                {...dis(d.disabled, d.key === fromKey ? "giorno_attuale" : "giorno_passato")}
                onClick={() => !d.disabled && onPick(d.key)}
              >
                <span>{d.initial}</span>
                <b>{d.day}</b>
                <i />
              </button>
            ))}
          </div>
          {check.state !== "idle" && (
            <Card variant={check.state === "ok" ? "ok" : check.state === "warn" ? "warn" : "flat"} inset>
              <div style={{ padding: check.state === "checking" || check.state === "error" ? "12px 0" : undefined }}>
                {check.state === "checking" ? (
                  <p className={s.tiny} role="status" style={{ margin: 0 }}>
                    Controllo i conflitti…
                  </p>
                ) : check.state === "error" ? (
                  <p className={s.tiny} role="alert" style={{ margin: 0 }}>
                    Non riesco a controllare i conflitti adesso. Puoi spostarla lo stesso: ti avviso dopo se serve.
                  </p>
                ) : (
                  <>
                    <div className={`${s.b15} ${check.state === "ok" ? s.okText : ""}`}>
                      <Icon name={check.state === "ok" ? "check" : "alert"} size={16} />
                      {check.state === "ok" ? `${pickedName ? pickedName.charAt(0).toUpperCase() + pickedName.slice(1) : "Il giorno"} va bene` : "Attenzione"}
                    </div>
                    <p className={s.tiny}>{check.message ?? "Nessun conflitto con le sedute vicine."}</p>
                  </>
                )}
              </div>
            </Card>
          )}
        </>
      ) : (
        <div className={s.mt}>
          <p className={s.tiny} style={{ marginTop: 0 }}>
            Versione breve, senza salite, tapis roulant o un ritocco AI: le scelte sono nella scheda della seduta. Quelle con AI usano un ritocco.
          </p>
          <Lbl>Ritocchi AI</Lbl>
          {edits ? <Quota left={edits.left} limit={edits.limit} what="ritocchi AI" when={edits.when} /> : <p className={s.tiny}>Non so ancora quanti ritocchi ti restano.</p>}
        </div>
      )}
    </Sheet>
  );
}
