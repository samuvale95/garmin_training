"use client";

import { Button, Card, Icon, Row } from "@/components/v2";
import { capitalize, formatShortDate } from "@/lib/format";
import { draftMessage, type DraftValidation } from "@/lib/programDrafts";
import { sessionDistanceKm, shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import type { TrainingSession } from "@/lib/types";
import s from "./onboarding.module.css";

export interface PlanReadyViewProps {
  sessions: TrainingSession[];
  goal: { name: string; raceDate: string | null } | null;
  validation: DraftValidation | null | undefined;
  /** The watch is connected: the CTA sends the plan there. */
  watch: boolean;
  busy: boolean;
  error: string | null;
  onActivate: () => void;
  /** The full draft editor (conflicts are resolved there). */
  draftHref: string;
}

const mondayOf = (key: string) => {
  const d = new Date(`${key}T12:00:00`);
  return shiftDateKey(key, -((d.getDay() + 6) % 7));
};

const nf1 = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });

/** Mock-up `piano_pronto`: the generated draft in brief (weekly volume, sessions a week,
 * peak week, the first week's sessions), then activation, which also queues the
 * sessions for the watch (server-side Garmin push). Distances are estimated from the
 * sessions' steps, as everywhere else in the app. */
export function PlanReadyView({ sessions, goal, validation, watch, busy, error, onActivate, draftHref }: PlanReadyViewProps) {
  const weeks = new Map<string, TrainingSession[]>();
  for (const session of [...sessions].sort((a, b) => a.date.localeCompare(b.date))) {
    const k = mondayOf(session.date);
    weeks.set(k, [...(weeks.get(k) ?? []), session]);
  }
  const weekList = [...weeks.entries()];
  const km = weekList.map(([, list]) => list.reduce((sum, x) => sum + sessionDistanceKm(x), 0));
  const peak = Math.max(0, ...km);
  const perWeek = weekList.length ? sessions.length / weekList.length : 0;
  const first = weekList[0]?.[1] ?? [];

  const today = toDateKey(new Date());
  const weeksToRace = goal?.raceDate && goal.raceDate > today ? Math.ceil((new Date(`${goal.raceDate}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) / (7 * 86_400_000)) : null;
  const conflict = validation?.status === "conflict";
  const missing = validation?.status === "insufficient_data" ? validation.missing_data : [];

  return (
    <div className={s.screen}>
      <div className={s.body} style={{ paddingTop: "calc(16px + env(safe-area-inset-top, 0px))" }}>
        <h1 className={s.greet}>
          <span className={`t-ser ${s.ser}`}>Ecco</span> il tuo piano.
        </h1>
        <p className={s.lead} style={{ marginTop: 8 }}>
          {weeksToRace != null && goal ? `${weeksToRace} settimane fino a ${goal.name}. ` : ""}
          {weekList.length > 0 ? `Le prime ${weekList.length} sono pronte; le altre le scrivo man mano, guardando come vai.` : "Nessuna seduta nella bozza."}
        </p>
      </div>

      <Card className={s.cardGap}>
        <div className="t-lbl">Volume settimanale</div>
        <div className={s.bars} aria-hidden="true">
          {km.map((v, i) => (
            <div key={i} className={s.bar} data-first={i === 0 || undefined}>
              <i style={{ height: `${peak > 0 ? Math.max(8, (v / peak) * 72) : 8}px` }} />
              <small>S{i + 1}</small>
            </div>
          ))}
        </div>
        <div className={s.split3}>
          <div>
            <div className={`t-num ${s.num}`}>{weekList.length}</div>
            <div className={`t-lbl ${s.lbl}`}>settimane</div>
          </div>
          <div>
            <div className={`t-num ${s.num}`}>{nf1.format(perWeek)}</div>
            <div className={`t-lbl ${s.lbl}`}>sedute/sett.</div>
          </div>
          <div>
            <div className={`t-num ${s.num}`}>{Math.round(peak)}</div>
            <div className={`t-lbl ${s.lbl}`}>km di picco</div>
          </div>
        </div>
      </Card>

      {first.length > 0 && (
        <Card variant="flat" aria-label="Prima settimana">
          {first.map((x, i) => (
            <Row key={x.id ?? `${x.date}-${i}`} label={capitalize(formatShortDate(x.date))} value={x.title} />
          ))}
        </Card>
      )}

      {conflict && (
        <Card variant="warn">
          <b>Da sistemare prima di attivare</b>
          <ul className={s.lead} style={{ paddingLeft: 18 }}>
            {validation!.conflicts.slice(0, 3).map((c, i) => (
              <li key={i}>{draftMessage(c)}</li>
            ))}
          </ul>
        </Card>
      )}
      {missing.length > 0 && (
        <div className={s.pad}>
          <p className={s.lead}>Mancano alcuni dati ({missing.join(", ")}): il piano parte prudente e si aggiusta con le prime corse.</p>
        </div>
      )}

      <div className={s.foot}>
        {error && (
          <p className={s.formError} role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}
        {conflict ? (
          <Button href={draftHref} data-track="onboarding.pronto.review">
            Rivedi la bozza
          </Button>
        ) : (
          <Button icon={watch ? "watch" : undefined} busy={busy} busyLabel="Attivo…" data-track="onboarding.pronto.activate" onClick={onActivate} disabled={sessions.length === 0} disabledReason="bozza_vuota">
            {watch ? "Manda all'orologio" : "Attiva il piano"}
          </Button>
        )}
        <Button variant="ghost" href={draftHref} data-track="onboarding.pronto.draft">
          Vedi tutte le sedute
        </Button>
      </div>
    </div>
  );
}
