"use client";

import type { ReactNode } from "react";
import { Button, Card, ChipGroup, ErrorState, Field, Icon, PhaseBar, Row, ScreenHeader, Segmented, Stage, type Phase } from "@/components/v2";
import { Bars, Lbl, Quota } from "./bits";
import { AVOID, DAY_LETTERS, DAY_NAMES, DAY_SHORT, EXTRA, GOALS, LIKES, WEEKDAY_MAX, WEEKEND_MAX, WHERE, isRace, minutesText, type CreateState, type GoalKind, type Push, type TargetMode } from "./createPlan";
import { dayMonth } from "./sessionInfo";
import type { PlanCredit } from "./ProgramScreens";
import s from "./piano.module.css";

interface StepProps {
  state: CreateState;
  set: (patch: Partial<CreateState>) => void;
  onBack: () => void;
  onNext: () => void;
}

function StepFrame({ n, title, onBack, children, cta }: { n: number; title: string; onBack: () => void; children: ReactNode; cta: ReactNode }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="" sub={`Su misura, ${n} di 4`} onBack={onBack} />
      <div className={s.pad}>
        <h2 className={`${s.title} ${s.titleLg}`}>{title}</h2>
        {children}
      </div>
      <div className="ui-cta">{cta}</div>
    </div>
  );
}

export interface Prediction {
  now: string;
  weeks: number;
  verdict: string | null;
  tone: "ok" | "warn" | null;
}

/** `crea_obiettivo`. */
export function GoalStep({ state, set, onBack, onNext, prediction, timeError }: StepProps & { prediction: Prediction | null; timeError: string | null }) {
  const race = isRace(state.goal);
  return (
    <StepFrame
      n={1}
      title="Per cosa corri?"
      onBack={onBack}
      cta={
        <Button onClick={onNext} disabled={race && (!state.date || (state.target === "preciso" && !!timeError))} disabledReason="campi_mancanti" data-track="create.goal-next">
          Avanti
        </Button>
      }
    >
      <div className={s.mt}>
        <ChipGroup<GoalKind> label="Obiettivo" options={GOALS.map((g) => ({ value: g.value, label: g.label }))} value={state.goal} onChange={(goal) => set({ goal })} track="create.goal" />
      </div>
      {race && (
        <>
          <div className={s.mt}>
            <Field label="Data" type="date" value={state.date} min={new Date().toISOString().slice(0, 10)} onChange={(e) => set({ date: e.target.value })} data-track="create.date" />
          </div>
          <Lbl>Tempo obiettivo</Lbl>
          <Segmented<TargetMode>
            label="Tempo obiettivo"
            value={state.target}
            onChange={(target) => set({ target })}
            track="create.target"
            options={[
              { value: "finire", label: "Finire" },
              { value: "migliorare", label: "Migliorare" },
              { value: "preciso", label: "Tempo preciso" },
            ]}
          />
          {state.target === "preciso" && (
            <div className={s.mt}>
              <Field label="Tempo" inputMode="numeric" placeholder="m:ss o h:mm:ss" value={state.time} onChange={(e) => set({ time: e.target.value })} error={state.time ? timeError : null} data-track="create.time" />
            </div>
          )}
          {prediction && (
            <Card variant="flat" inset>
              <div className={s.split} style={{ padding: "12px 0" }}>
                <div>
                  <div className="t-lbl">Oggi sei a</div>
                  <div className="t-num" style={{ fontSize: 30 }}>
                    {prediction.now}
                  </div>
                </div>
                {prediction.verdict && (
                  <div style={{ textAlign: "right" }}>
                    <div className="t-lbl">In {prediction.weeks} settimane</div>
                    <div className={`${s.b15} ${prediction.tone === "ok" ? s.okText : prediction.tone === "warn" ? s.warnText : ""}`} style={{ justifyContent: "flex-end" }}>
                      {prediction.verdict}
                    </div>
                  </div>
                )}
              </div>
            </Card>
          )}
        </>
      )}
    </StepFrame>
  );
}

/** `crea_tempo`. */
export function TimeStep({ state, set, onBack, onNext }: StepProps) {
  const toggle = (d: number) => set({ days: state.days.includes(d) ? state.days.filter((x) => x !== d) : [...state.days, d].sort() });
  return (
    <StepFrame
      n={2}
      title="Quanto tempo hai?"
      onBack={onBack}
      cta={
        <Button onClick={onNext} disabled={state.days.length < 2} disabledReason="almeno_due_giorni" data-track="create.time-next">
          Avanti
        </Button>
      }
    >
      <Lbl>Giorni in cui puoi</Lbl>
      <div className={s.weekdays} role="group" aria-label="Giorni in cui puoi">
        {DAY_LETTERS.map((l, i) => (
          <button key={i} type="button" aria-pressed={state.days.includes(i)} aria-label={DAY_NAMES[i]} onClick={() => toggle(i)} data-track="create.day">
            {l}
          </button>
        ))}
      </div>
      {state.days.length < 2 && <p className={s.tiny}>Scegli almeno due giorni.</p>}
      <Lbl>Il lungo</Lbl>
      <ChipGroup<"5" | "6">
        label="Il lungo"
        value={String(state.longDay) as "5" | "6"}
        onChange={(v) => set({ longDay: Number(v) as 5 | 6, days: state.days.includes(Number(v)) ? state.days : [...state.days, Number(v)].sort() })}
        options={[
          { value: "5", label: "Sabato" },
          { value: "6", label: "Domenica" },
        ]}
        track="create.long"
      />
      <Lbl>Feriali, al massimo</Lbl>
      <Segmented label="Feriali, al massimo" value={String(state.weekday)} onChange={(v) => set({ weekday: Number(v) })} options={WEEKDAY_MAX.map((m) => ({ value: String(m), label: minutesText(m) }))} track="create.weekday" />
      <Lbl>Weekend, al massimo</Lbl>
      <Segmented label="Weekend, al massimo" value={String(state.weekend)} onChange={(v) => set({ weekend: Number(v) })} options={WEEKEND_MAX.map((m) => ({ value: String(m), label: minutesText(m) }))} track="create.weekend" />
    </StepFrame>
  );
}

/** `crea_pref`: tastes and limits as chips, no free text. */
export function PrefStep({ state, set, onBack, onNext }: StepProps) {
  const opts = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
  return (
    <StepFrame
      n={3}
      title="Come ti piace?"
      onBack={onBack}
      cta={
        <Button onClick={onNext} data-track="create.pref-next">
          Avanti
        </Button>
      }
    >
      <Lbl>Lavori che preferisci</Lbl>
      <ChipGroup multiple label="Lavori che preferisci" options={opts(LIKES)} value={state.likes} onChange={(likes) => set({ likes })} track="create.likes" />
      <Lbl>Dove corri</Lbl>
      <ChipGroup multiple label="Dove corri" options={opts(WHERE)} value={state.where} onChange={(where) => set({ where })} track="create.where" />
      <Lbl>In più</Lbl>
      <ChipGroup multiple label="In più" options={opts(EXTRA)} value={state.extra} onChange={(extra) => set({ extra })} track="create.extra" />
      <Lbl>Da evitare</Lbl>
      <ChipGroup multiple label="Da evitare" options={opts(AVOID)} value={state.avoid} onChange={(avoid) => set({ avoid })} track="create.avoid" />
      <Lbl>Quanto spingere</Lbl>
      <Segmented<Push>
        label="Quanto spingere"
        value={state.push}
        onChange={(push) => set({ push })}
        track="create.push"
        options={[
          { value: "prudente", label: "Prudente" },
          { value: "equilibrato", label: "Equilibrato" },
          { value: "ambizioso", label: "Ambizioso" },
        ]}
      />
    </StepFrame>
  );
}

export interface SummaryProps {
  state: CreateState;
  phases: Phase[];
  weeks: number;
  growthPct: number | null;
  credit: PlanCredit | null;
  busy: boolean;
  error: string | null;
  quotaError: string | null;
  onBack: () => void;
  onCreate: () => void;
}

/** `crea_riepilogo`: phases, days, rules, then the credit is used. */
export function SummaryStep({ state, phases, weeks, growthPct, credit, busy, error, quotaError, onBack, onCreate }: SummaryProps) {
  const race = isRace(state.goal) && phases.length > 0;
  const spent = !!credit?.exhaustedLabel || !!quotaError;
  return (
    <StepFrame
      n={4}
      title="Il tuo piano, in breve"
      onBack={onBack}
      cta={
        <Button onClick={onCreate} busy={busy} busyLabel="Salvo le scelte…" disabled={spent} disabledReason="credito_finito" data-track="create.submit">
          Crea il piano
        </Button>
      }
    >
      <></>
      <Card inset>
        {race ? (
          <>
            <div className="t-lbl">
              {weeks} settimane fino al {dayMonth(state.date)}
            </div>
            <div className={s.phases}><PhaseBar phases={phases} /></div>
            <p className={s.tiny} style={{ marginTop: 10 }}>
              Il volume di ogni settimana lo calcolo dalle tue corse quando creo il piano.
            </p>
          </>
        ) : (
          <>
            <div className="t-lbl">Senza gara</div>
            <p className={s.tiny}>Costruisco tre settimane alla volta, poi le rinnovo guardando come sono andate.</p>
          </>
        )}
      </Card>
      <Card variant="flat" inset>
        <Row icon="flag" label={`${state.days.length} sedute a settimana`} value={state.days.map((d) => DAY_SHORT[d]).join(", ")} chevron={false} />
        <Row icon="moon" label={`Lungo ${state.longDay === 5 ? "il sabato" : "la domenica"}`} value={`fino a ${minutesText(state.weekend)}`} chevron={false} />
        {growthPct != null && <Row icon="bolt" label="Crescita" value={`al massimo +${growthPct}%`} chevron={false} />}
        <Row icon="heart" label="Una settimana leggera" value="ogni 4" chevron={false} />
      </Card>
      <div className={s.mt}>
        {credit && <Quota left={quotaError ? 0 : credit.left} limit={credit.limit} what="piano su misura" when={spent ? credit.when : "ne usi 1"} />}
      </div>
      {(quotaError || error) && (
        <p className={s.alert} role="alert" style={{ margin: "12px 0 0" }}>
          {quotaError ?? error}
        </p>
      )}
    </StepFrame>
  );
}

export const GENERATION_STEPS = ["Salvo le tue scelte", "Disegno il piano"] as const;

/** `generazione_piano`: the walking loader on the real job (save → generating → ready).
 * The job reports no percentage, so none is shown. */
export function GenerationStage({ step, done, onLeave }: { step: 0 | 1; done: boolean; onLeave?: () => void }) {
  return (
    <Stage
      kicker="Piano su misura"
      steps={GENERATION_STEPS}
      step={step}
      progress={null}
      rig="walk"
      done={done}
      title={["Il tuo", "piano", "è pronto"]}
      tag="Ora controllalo nella bozza."
      action={
        onLeave && !done ? (
          <div className={s.stageLinks}>
            <button type="button" className={s.stageLink} onClick={onLeave} data-track="generation.leave">
              Lo ritrovo nelle bozze
            </button>
          </div>
        ) : undefined
      }
    />
  );
}

export interface DraftWeek {
  label: string;
  value: string;
}

export interface DraftViewProps {
  name: string;
  volume: { values: number[]; axis: string[]; label: string } | null;
  conflicts: string[];
  warnings: string[];
  weeks: DraftWeek[];
  error: string | null;
  busy: boolean;
  editHref: string;
  onActivate: () => void;
  onDelete: () => void;
  canActivate: boolean;
}

/** `bozza`: check before it becomes the plan; conflicts first. */
export function DraftView({ name, volume, conflicts, warnings, weeks, error, busy, editHref, onActivate, onDelete, canActivate }: DraftViewProps) {
  return (
    <div className={s.screen}>
      <ScreenHeader title={name} sub="Bozza" back="/week/programs" />
      {volume && (
        <Card>
          <div className="t-lbl">{volume.label}</div>
          <Bars values={volume.values} current={0} axis={volume.axis} label={`${volume.label}: ${volume.values.join(", ")}`} />
        </Card>
      )}
      {conflicts.length > 0 && (
        <Card variant="warn">
          <div className={s.b15} role="alert">
            <Icon name="alert" size={16} /> {conflicts.length === 1 ? "Un conflitto" : `${conflicts.length} conflitti`}
          </div>
          {conflicts.map((c, i) => (
            <p key={i} className={s.tiny}>
              {c}
            </p>
          ))}
          <div className={s.mtS}>
            <Button variant="secondary" inline href={editHref} data-track="draft.fix">
              Correggi le sedute
            </Button>
          </div>
        </Card>
      )}
      {warnings.length > 0 && (
        <Card variant="flat">
          <div style={{ padding: "12px 0" }}>
            <div className="t-lbl">Da controllare</div>
            {warnings.map((w, i) => (
              <p key={i} className={s.tiny}>
                {w}
              </p>
            ))}
          </div>
        </Card>
      )}
      {weeks.length > 0 && (
        <Card variant="flat" aria-label="Settimane della bozza">
          {weeks.map((w) => (
            <Row key={w.label} label={w.label} value={w.value} chevron={false} />
          ))}
        </Card>
      )}
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      <div className="ui-cta">
        <Button onClick={onActivate} busy={busy} busyLabel="Controllo…" disabled={!canActivate} disabledReason={conflicts.length ? "conflitti" : "bozza_vuota"} data-track="draft.activate">
          Attiva: vedi cosa cambia sull&apos;orologio
        </Button>
        <Button variant="ghost" href={editHref} data-track="draft.edit">
          Modifica le sedute
        </Button>
        <Button variant="ghost" onClick={onDelete} data-track="draft.delete">
          Elimina la bozza
        </Button>
      </div>
    </div>
  );
}

export function DraftFailed({ message, onRetry, busy }: { message: string; onRetry?: () => void; busy: boolean }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="Bozza" back="/week/programs" />
      <ErrorState
        title="Il piano non è venuto"
        body={`${message} La bozza e le tue scelte sono salvate; il credito non è stato usato.`}
        actions={
          <>
            {onRetry && (
              <Button onClick={onRetry} busy={busy} icon="sync" data-track="draft.retry-generate">
                Riprova
              </Button>
            )}
            <Button variant="ghost" href="/week/programs" data-track="draft.back-programs">
              Torna ai programmi
            </Button>
          </>
        }
      />
    </div>
  );
}
