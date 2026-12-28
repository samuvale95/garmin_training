"use client";

import type { CSSProperties, ReactNode } from "react";
import { Button, Card, Fiato, Icon, ScreenHeader, Segmented, Sheet, Stat } from "@/components/v2";
import { ErrorNotice } from "@/components/ErrorNotice";
import { dis } from "@/lib/disabled";
import { Lbl, Quota, Relief } from "./bits";
import { detailDistanceLabel, minutesLabel, weekdayName, type Segment, type SessionPhase } from "./sessionInfo";
import { useDisplayUnits } from "@/lib/settings";
import s from "./piano.module.css";
import d from "./dayDetail.module.css";

export interface DayDetailViewProps {
  /** "Venerdì 15". */
  title: string;
  /** "Settimana 6". */
  sub?: string;
  kicker: string;
  heroLines: [string, string];
  minutes: number;
  km: number | null;
  estimatedDuration?: boolean;
  estimatedDistance?: boolean;
  finalPace: string | null;
  segments: Segment[];
  phases?: SessionPhase[];
  description?: string | null;
  /** Live watch workouts carry no steps: say where the detail is. */
  noSteps?: boolean;
  /** A session whose steps cannot be read. */
  warning?: string | null;
  detailHref: string | null;
  onMove?: () => void;
  /** A move that did not go through. */
  error?: string | null;
  extra?: ReactNode;
}

/** `giorno`: a planned session, hero + numbers + profile + phases, "Sposta o adatta". */
export function DayDetailView({
  title, sub, kicker, heroLines, minutes, km, estimatedDuration, estimatedDistance, finalPace,
  segments, phases, description, noSteps, warning, detailHref, onMove, error, extra,
}: DayDetailViewProps) {
  const rows = phases ?? segments.map((segment) => ({
    label: segment.label,
    detail: minutesLabel(segment.minutes),
    pace: segment.paceLabel,
    kind: segment.kind,
    distance: 0,
    steps: [],
  }));
  return (
    <div className={s.screen}>
      <ScreenHeader title={title} sub={sub} back="/week" />
      <Card>
        <div className="t-lbl">{kicker}</div>
        <h2 className={d.title}>
          {heroLines[0]}
          {heroLines[1] && <span className={d.titleContinuation}> {heroLines[1]}</span>}
        </h2>
        <DetailMetrics minutes={minutes} km={km} estimatedDuration={estimatedDuration} estimatedDistance={estimatedDistance} pace={finalPace} paceLabel="Passo finale" />
      </Card>
      {(rows.length > 0 || segments.length > 0) && (
        <Card aria-label="Fasi della seduta">
          <h3 className={d.sectionTitle}>Fasi della seduta</h3>
          {segments.length > 0 && <div className={d.profile}><Relief segments={segments} height={80} /></div>}
          <SessionPhaseList phases={rows} />
        </Card>
      )}
      {noSteps && <p className={d.dayNote}>Questa seduta arriva dal calendario dell&apos;orologio: le fasi sono nei dettagli.</p>}
      {warning && <p className={d.dayNote}>{warning}</p>}
      <ErrorNotice advice={error} className={s.alert} />
      <div className="ui-cta">
        {detailHref && (
          <Button href={detailHref} data-track="day.details">
            Dettaglio allenamento
          </Button>
        )}
        {onMove && (
          <Button variant="secondary" onClick={onMove} data-track="day.move-open">
            Sposta o adatta
          </Button>
        )}
      </div>
      {description && <Card><DetailDisclosure label="Note sulla seduta" track="day.notes"><p className={d.description}>{description}</p></DetailDisclosure></Card>}
      {extra}
    </div>
  );
}

export function DetailMetrics({ minutes, km, estimatedDuration, estimatedDistance, pace, paceLabel }: {
  minutes: number;
  km: number | null;
  estimatedDuration?: boolean;
  estimatedDistance?: boolean;
  pace: string | null;
  paceLabel: string;
}) {
  const units = useDisplayUnits();
  if (minutes <= 0 && !km && !pace) return null;
  return (
    <div className={d.metrics}>
      {minutes > 0 && <Stat value={minutesLabel(minutes)} label={estimatedDuration ? "Durata stimata" : "Durata"} />}
      {km != null && km > 0 && <Stat value={detailDistanceLabel(km, units)} unit={units} label={estimatedDistance ? "Distanza stimata" : "Distanza"} />}
      {pace && <Stat value={<span className={d.paceMetric}>{pace}</span>} label={paceLabel} />}
    </div>
  );
}

const PHASE_COLOR: Record<SessionPhase["kind"], string> = {
  warmup: "var(--sport-easy)",
  interval: "var(--accent)",
  recovery: "var(--sport-long)",
  rest: "var(--sport-rest)",
  cooldown: "var(--sport-easy)",
};

export function SessionPhaseList({ phases, showDistance }: { phases: SessionPhase[]; showDistance?: boolean }) {
  const units = useDisplayUnits();
  return (
    <ol className={`${d.phaseList}${showDistance ? ` ${d.structure}` : ""}`} role="list">
      {phases.map((phase, index) => (
        <li key={index} className={`${d.phase} ${d.markedPhase}`} style={{ "--phase-color": PHASE_COLOR[phase.kind] } as CSSProperties}>
          <div>
            <div className={d.phaseName}>{phase.label}</div>
            {phase.detail && <div className={d.phaseDetail}>{phase.detail}</div>}
          </div>
          {(phase.pace || (showDistance && phase.distance > 0)) && (
            <div className={d.phaseNumbers}>
              {phase.pace && <div className={d.phaseValue}>{phase.pace}</div>}
              {showDistance && phase.distance > 0 && <div className={d.phaseDetail}>{detailDistanceLabel(phase.distance, units)} {units}</div>}
            </div>
          )}
          {phase.steps.length > 0 && (
            <ol className={d.circuit}>
              {phase.steps.map((step, index) => (
                <li key={index}>
                  <div className={d.phaseName}>{step.label}</div>
                  <div className={d.phaseDetail}>{step.detail}{step.pace && <> · <span className={d.phaseValue}>{step.pace}</span></>}</div>
                </li>
              ))}
            </ol>
          )}
        </li>
      ))}
    </ol>
  );
}

export function DetailDisclosure({ label, track, children, id }: { label: string; track: string; children: ReactNode; id?: string }) {
  return (
    <details className={d.disclosure} id={id}>
      <summary data-track={track}>{label}</summary>
      <div className={d.disclosureContent}>{children}</div>
    </details>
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
