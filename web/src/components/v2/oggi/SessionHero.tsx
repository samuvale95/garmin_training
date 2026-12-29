"use client";

import Link from "next/link";
import { Button, Card, Icon, type RunnerKind } from "@/components/v2";
import { getSessionAnimation, sessionAnimationKind } from "@/lib/sessionVisuals";
import { Relief } from "./Charts";
import { Figure } from "./Figure";
import { splitTitle, type SessionPhase } from "./model";
import { Reading } from "./Reading";
import { sessionReading } from "./screen";
import { useReading } from "./useReading";
import type { SessionVM, TodayActions, TodayVM } from "./viewModel";
import s from "./today.module.css";

/** La posa di ogni tipo di fase di una corsa. Per le ripetute non si usa l'animazione
 * `intervals`, che a metà ciclo cammina e contraddirebbe i numeri. */
const POSE: Record<SessionPhase["type"], RunnerKind> = {
  warmup: "easy",
  interval: "tempo",
  recovery: "walk",
  rest: "walk",
  cooldown: "easy",
};

export const titleSize = (text: string) => (text.length <= 9 ? 52 : text.length <= 13 ? 42 : 34);

/** La seduta di oggi: l'unico protagonista della schermata. */
export function SessionHero({ session, proposal, actions }: { session: SessionVM; proposal: TodayVM["proposal"]; actions: TodayActions }) {
  const [line1, line2] = splitTitle(session.title);
  const size = Math.min(titleSize(line1), line2 ? titleSize(line2) : 52);
  const phases = session.phases;
  const charted = phases.length > 1;
  const total = phases.reduce((a, p) => a + p.minutes, 0) || 1;
  const bounds = phases.reduce<number[]>((out, p) => [...out, (out.at(-1) ?? 0) + p.minutes / total], []);
  const indexAt = (fraction: number) => Math.max(0, bounds.findIndex((end) => fraction < end));
  const reading = useReading(indexAt, (i) => bounds[i] - phases[i].minutes / total / 2, charted);
  const shown = sessionReading(session, reading.index);

  const sport = session.sport ?? (session.running ? "running" : session.kicker.replace(/^Oggi,\s*/i, ""));
  const animation = session.animation ?? sessionAnimationKind({ ...session, sport });
  const rest: RunnerKind = session.done ? "celebrate" : proposal && session.running ? "laces" : getSessionAnimation(animation).sprite;
  const userPhase = reading.userIndex == null ? null : phases[reading.userIndex];
  const openPhases = () => actions.openSheet("fasi");

  return (
    <Card as="article" className={s.hero} aria-labelledby="today-session-title">
      <div className={s.top}>
        <div className={s.topText}>
          <div className="t-lbl">{session.kicker}</div>
          <h2 id="today-session-title" className={s.title} style={{ ["--title" as string]: `${size}px` }}>
            <Link href={session.href} data-track="today.open-session" className={s.titleLink}>
              <span className="t-disp">{line1}</span>
              {line2 && <span className={`t-disp ${s.accent}`}>{line2}</span>}
            </Link>
          </h2>
          {session.done && (
            <p className={s.ok}>
              <Icon name="check" size={16} /> Fatta
            </p>
          )}
        </div>
        <Figure rest={rest} poses={session.running && charted ? ["easy", "tempo", "walk"] : []} pose={session.running && userPhase ? POSE[userPhase.type] : null} />
      </div>

      {proposal && (
        <section className={s.proposal} aria-label="Proposta di adattamento">
          <div className={s.proposalTitle}>
            <Icon name="alert" size={16} /> Ti propongo di adattarla
          </div>
          <p className={s.muted}>{proposal.detail} Non usa ritocchi.</p>
          <Button busy={actions.proposalBusy} busyLabel="Adatto…" onClick={actions.applyProposal} data-track="today.proposal-apply">
            {proposal.label}
          </Button>
          <Button variant="ghost" onClick={actions.keepSession} data-track="today.proposal-keep">
            Tengo la seduta
          </Button>
        </section>
      )}

      {session.warning && (
        <p className={s.warning} role="alert">
          <Icon name="alert" size={16} />
          <span>{session.warning}</span>
        </p>
      )}

      <Reading items={shown.items} />
      {charted ? (
        <>
          <Relief
            phases={phases}
            active={reading.index}
            position={reading.position}
            onRead={reading.onRead}
            onClear={reading.onClear}
            onIndex={reading.onIndex}
            onOpen={openPhases}
            count={phases.length}
            index={reading.index}
            label="Fasi della seduta: frecce per leggerle, Invio per l’elenco"
            valueText={shown.valueText}
            track="today.relief"
          />
          <div className={s.hintRow}>
            <span className={s.hint}>
              <span className={s.onTouch}>Scorri col dito sul grafico</span>
              <span className={s.onHover}>Passa il cursore sul grafico</span>
            </span>
            <button type="button" className={s.textButton} onClick={openPhases} data-track="today.open-phases">
              Tutte le fasi <Icon name="chev" size={14} />
            </button>
          </div>
        </>
      ) : (
        session.description && <p className={s.description}>{session.description}</p>
      )}

      {(session.watch || (!proposal && !session.done)) && (
        <div className={s.foot}>
          {session.watch && (
            <button type="button" className={s.watch} data-state={session.watch.state} onClick={() => actions.openSheet("garmin_stato")} data-track="today.watch-state">
              <Icon name={session.watch.state === "failed" ? "alert" : "watch"} size={16} />
              <span>{session.watch.line}</span>
            </button>
          )}
          {!proposal && !session.done && (
            <Button variant="secondary" inline onClick={() => actions.openSheet("sposta")} data-track="today.move-or-adapt">
              Sposta o adatta
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
