"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, Icon, RunnerAnim, Skeleton, type RunnerKind } from "@/components/v2";
import type { DisplayUnits } from "@/lib/settings";
import { PaceLine, Ring } from "./Charts";
import { Figure } from "./Figure";
import { minutesText, paceFor, paceUnit } from "./model";
import { Reading } from "./Reading";
import { SPORT_WORD, type ReadingItem } from "./screen";
import { useReading } from "./useReading";
import type { PostVM, TodayActions, WeekDoneVM } from "./viewModel";
import s from "./today.module.css";

const EFFORT_WORD: Record<string, string> = { facile: "facile", giusta: "giusta", dura: "dura", troppo: "troppo" };
const BODY_WORD: Record<string, string> = { bene: "bene", stanco: "stanco", dolore: "dolore" };

/** A seduta fatta il protagonista è il verdetto. */
export function VerdictHero({ post, units, weekDone, actions }: { post: PostVM; units: DisplayUnits; weekDone: WeekDoneVM | null; actions: TodayActions }) {
  const router = useRouter();
  const sport = post.sport ?? "running";
  const running = sport === "running";
  const word = SPORT_WORD[sport] ?? "seduta";
  const ck = post.checkin;
  const weekComplete = ck ? weekDone : null;
  const runner: RunnerKind = ck?.body === "stanco" || ck?.body === "dolore" ? "recover" : ck ? "celebrate" : "drink";
  const pace = post.pace;
  const values = pace?.values ?? [];
  const last = Math.max(1, values.length - 1);
  const charted = !ck && values.length >= 2;
  const reading = useReading(
    (fraction) => Math.round(fraction * last),
    (i) => i / last,
    charted,
  );

  const unit = paceUnit(sport, units).slice(1);
  const band = pace?.band ? `${paceFor(sport, pace.band[1], units)}–${paceFor(sport, pace.band[0], units)}` : null;
  const minuteOf = (i: number) => Math.round((i / last) * (pace?.minutes ?? 0));
  const whereIs = (v: number) => (!pace?.band ? null : v > pace.band[0] ? "più lento" : v < pace.band[1] ? "più veloce" : "in fascia");

  let items: ReadingItem[] = [];
  let valueText = "";
  if (pace) {
    const i = reading.index;
    items =
      i == null
        ? [
            { value: String(Math.round(pace.minutes)), unit: "min", label: "durata" },
            { value: pace.avg ?? "—", label: `al ${unit} di media` },
            ...(band ? [{ value: band, label: `fascia al ${unit}`, text: true }] : []),
          ]
        : [
            { value: String(minuteOf(i)), unit: "min", label: "minuto" },
            { value: paceFor(sport, values[i], units), label: `al ${unit}` },
            ...(pace.band ? [{ value: whereIs(values[i])!, label: "rispetto alla fascia", text: true }] : []),
          ];
    valueText =
      i == null
        ? `Intera seduta: ${Math.round(pace.minutes)} minuti${pace.avg ? `, media ${pace.avg} al ${unit}` : ""}`
        : [`Minuto ${minuteOf(i)}`, `${paceFor(sport, values[i], units)} al ${unit}`, whereIs(values[i])].filter(Boolean).join(", ");
  }
  const userAt = reading.userIndex;
  const pose: RunnerKind | null = !running || userAt == null || !pace ? null : whereIs(values[userAt]) === "più lento" ? "easy" : "tempo";

  return (
    <>
      <Card as="article" className={s.hero} aria-label={`${running ? "Corsa" : "Seduta"} di oggi: ${post.verdict}`}>
        <div className={s.top}>
          <div className={s.topText}>
            <div className="t-lbl">Oggi, {word}</div>
            {post.loading ? (
              <div className={s.verdict}>
                <Skeleton height={48} width="min(180px, 100%)" radius={8} />
              </div>
            ) : (
              <h2 className={s.verdict} data-long={post.verdict.split(" ").some((w) => w.length > 8) || undefined}>
                <Link href={post.href} data-track="today.open-run-title" className={s.titleLink}>
                  <span className={`t-disp ${s.accent}`}>{post.verdict}</span>
                </Link>
              </h2>
            )}
            {ck ? (
              <p className={s.ok}>
                <Icon name="check" size={16} /> Check-in fatto: {ck.effort ? EFFORT_WORD[ck.effort] : BODY_WORD[ck.body]}
              </p>
            ) : (
              post.verdictText && <p className={s.muted}>{post.verdictText}</p>
            )}
          </div>
          {weekComplete ? <div /> : <Figure rest={runner} poses={charted && running ? ["easy", "tempo"] : []} pose={pose} />}
        </div>

        {(post.ring != null || post.loading) && (
          <div className={s.ringRow}>
            <Ring value={post.ring} display={post.ring == null ? undefined : `${post.ring}%`} size={76} stroke={7} label={post.ring == null ? "Durata rispetto al piano non disponibile" : `${post.ring}% del tempo previsto`} />
            <div>
              <b>{post.ringSub}</b>
              <p className={s.muted}>Tempo {running ? "corso" : "fatto"} rispetto a quello previsto.</p>
            </div>
          </div>
        )}

        {charted && pace && (
          <>
            <Reading items={items} />
            <PaceLine
              values={values}
              band={pace.band}
              bandLabel={band ? "fascia" : null}
              minutes={pace.minutes}
              position={reading.position}
              onRead={reading.onRead}
              onClear={reading.onClear}
              onIndex={reading.onIndex}
              onOpen={() => router.push(post.href)}
              count={values.length}
              index={reading.index}
              label="Ritmo minuto per minuto: frecce per leggerlo, Invio per l’analisi"
              valueText={valueText}
              track="today.pace"
            />
            <div className={s.hintRow}>
              <span className={s.hint}>
                <span className={s.onTouch}>Scorri col dito sul grafico</span>
                <span className={s.onHover}>Passa il cursore sul grafico</span>
              </span>
              <Link href={post.href} className={s.textButton} data-track="today.open-run">
                Analisi <Icon name="chev" size={14} />
              </Link>
            </div>
          </>
        )}

        <div className={s.verdictActions}>
          {ck ? (
            <Button variant="secondary" href={post.href} data-track="today.open-run">
              Analisi della {running ? "corsa" : "seduta"}
            </Button>
          ) : (
            <Button onClick={() => actions.openSheet("checkin")} data-track="today.checkin">
              Com’è andata?
            </Button>
          )}
        </div>
      </Card>

      {weekComplete && (
        <Card href="/today/festa" className={s.weekDone} data-track="today.week-complete" aria-label="Settimana completa">
          <span className={s.weekArt}>
            <RunnerAnim kind="finish" />
          </span>
          <span className={s.weekText}>
            <span className="t-lbl">Settimana completa</span>
            <b>
              {weekComplete.done} di {weekComplete.planned} sedute, {minutesText(weekComplete.minutes)}
            </b>
          </span>
          <Icon name="chev" size={16} />
        </Card>
      )}
    </>
  );
}
