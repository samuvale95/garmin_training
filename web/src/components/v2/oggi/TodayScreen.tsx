"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { Button, Card, Icon, ProfileAvatar, Row, WorkoutGlyph, type RunnerKind } from "..";
import { Moment } from "../Moment";
import { Ring } from "./Charts";
import { Figure } from "./Figure";
import { longDate } from "./model";
import { SessionHero } from "./SessionHero";
import { greeting, splitRows } from "./screen";
import { rememberTodayShape, TodaySkeleton } from "./TodaySkeleton";
import { VerdictHero } from "./VerdictHero";
import type { RowVM, TodayActions, TodayVM } from "./viewModel";
import { WeekStrip } from "./WeekStrip";
import s from "./today.module.css";

/** The Oggi tab: header with the date and the greeting, then one protagonist -- the
 * session before it, the verdict after it, or the rest -- with what the day adds under
 * it, and the week beside it (under it on a phone). Presentational: data and actions
 * come in. */
export function TodayScreen({ vm, actions, avatarInitials }: { vm: TodayVM; actions: TodayActions; avatarInitials?: string }) {
  const [serif, rest] = greeting(vm);
  const context = vm.mode === "post" && vm.post ? vm.post.context : vm.dateKey ? longDate(vm.dateKey) : " ";
  const { missed, rows } = splitRows(vm.rows, vm.week);
  const calendar = vm.mode !== "loading" && vm.mode !== "empty";
  const readiness = vm.mode === "pre" ? vm.readiness : null;

  useEffect(() => {
    if (vm.dateKey && (vm.mode === "pre" || vm.mode === "rest")) rememberTodayShape(vm.dateKey, vm.mode);
  }, [vm.dateKey, vm.mode]);

  return (
    <div className={`today-page ${s.root}`} data-mode={vm.mode}>
      <header className={s.header}>
        <div>
          <div className="t-lbl">{context}</div>
          <h1 className={`ui-hd-greet ${s.greet}`}>
            <span className="t-ser">{serif}</span>
            {rest}
          </h1>
        </div>
        <span className={s.headAvatar}>
          <ProfileAvatar initials={avatarInitials} />
        </span>
      </header>

      {vm.stale && (
        <p className={s.notice} role="status">
          <Icon name="alert" size={16} /> Alcuni dati dell’orologio non sono aggiornati.{" "}
          <Link href="/profile/orologio?from=%2Ftoday" data-track="today.stale-sync">
            Come aggiornarli
          </Link>
        </p>
      )}

      {vm.moment && (
        <div className={s.moment}>
          <Moment key={vm.moment.id} id={vm.moment.id} figure="finish" title="Seduta fatta" text={vm.moment.text} />
        </div>
      )}

      {vm.mode === "loading" ? (
        <div className="ui-loading-placeholder" role="status" aria-label="Carico la seduta di oggi">
          <TodaySkeleton shape={vm.loadingShape} />
        </div>
      ) : (
        <div className={s.grid}>
          {readiness && (
            <div className={s.areaReady}>
              <Card href="/forma/prontezza" variant={readiness.low ? "warn" : "default"} className={s.ready} data-track="today.readiness" aria-label={`Prontezza ${readiness.score ?? "non disponibile"} su 100: ${readiness.title}. ${readiness.detail}`}>
                <Ring value={readiness.score} size={52} stroke={5} label={`Prontezza ${readiness.score ?? "non disponibile"} su 100`} />
                <span className={s.readyText}>
                  <span className="t-lbl">Prontezza, su 100</span>
                  <b>{readiness.title}</b>
                  <span>{readiness.detail.replace(/′/g, " min")}</span>
                </span>
                <Icon name="chev" size={16} />
              </Card>
            </div>
          )}

          <div className={s.areaMain}>
            {vm.mode === "empty" && (
              <StateHero
                title="Il primo passo è il tuo programma"
                body="Crea o importa una seduta per vederla qui."
                figure="laces"
                action={
                  <Button href="/week/programs" data-track="today.empty-programs">
                    Crea o importa
                  </Button>
                }
              />
            )}
            {vm.mode === "pre" && vm.session && <SessionHero session={vm.session} proposal={vm.proposal} actions={actions} />}
            {vm.mode === "post" && vm.post && <VerdictHero post={vm.post} units={vm.units ?? "km"} weekDone={vm.weekDone} actions={actions} />}
            {vm.mode === "rest" &&
              (vm.programsPaused ? (
                <StateHero
                  title="I tuoi programmi sono in pausa"
                  body="Riattiva un programma per riportare le sue sedute in Oggi e nel calendario."
                  figure="walk"
                  action={
                    <Button href="/week/programs" data-track="today.resume-programs">
                      Riattiva un programma
                    </Button>
                  }
                />
              ) : (
                <Card as="article" className={`${s.hero} ${s.restHero}`} aria-labelledby="today-rest-title">
                  <div className={s.top}>
                    <div className={s.topText}>
                      <div className="t-lbl">Oggi</div>
                      <h2 id="today-rest-title" className={`t-disp ${s.restTitle}`}>
                        Riposo
                      </h2>
                      <p className={s.muted}>{vm.restText}</p>
                    </div>
                    <Figure rest="recover" />
                  </div>
                </Card>
              ))}

            {vm.planNotice && (
              <Card variant="warn" aria-label="Calendario del programma">
                <div role="status">{vm.planNotice}</div>
              </Card>
            )}

            {vm.adaptation && (
              <Card variant="warn" aria-label="Proposta per il piano">
                <div className="t-lbl">Proposta per il piano</div>
                <ul className={s.lines}>
                  {vm.adaptation.lines.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
                <div className={s.pair}>
                  <Button busy={vm.adaptation.busy} onClick={() => actions.answerAdaptation("accept")} data-track="today.adaptation-accept">
                    Applica
                  </Button>
                  <Button variant="secondary" disabled={vm.adaptation.busy} onClick={() => actions.answerAdaptation("reject")} data-track="today.adaptation-reject">
                    Lascia così
                  </Button>
                </div>
              </Card>
            )}

            {vm.others.length > 0 && (
              <section className={s.rows} aria-label="Anche oggi">
                <h2 className={`t-lbl ${s.rowsLabel}`}>Anche oggi</h2>
                <Rows rows={vm.others} actions={actions} />
              </section>
            )}
          </div>

          {calendar && (
            <aside className={s.areaSide}>
              {vm.checkinYesterday && vm.mode !== "post" && (
                <div className={s.cta}>
                  <Button variant="secondary" onClick={() => actions.openSheet("checkin")} data-track="today.checkin-yesterday">
                    Com’è andata ieri?
                  </Button>
                </div>
              )}
              {vm.week && <WeekStrip days={vm.week.days} missed={missed} />}
              {rows.length > 0 && (
                <div className={s.rows}>
                  <Rows rows={rows} actions={actions} />
                </div>
              )}
              <div className={s.manual}>
                <button type="button" className={s.textButton} onClick={actions.addManual} data-track="today.manual-activity">
                  <Icon name="plus" size={16} /> Attività senza orologio
                </button>
              </div>
              {vm.live && (
                <p className={s.liveNote}>
                  Stai vedendo il calendario Garmin.{" "}
                  <Link href="/week/programs/new?source=import" data-track="today.import">
                    Importa un programma
                  </Link>{" "}
                  per vedere fasi, ritmi e obiettivo di ogni seduta.
                </p>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}

/** No session to show and a reason for it: same card as the protagonist, with the way out. */
function StateHero({ title, body, figure, action }: { title: string; body: string; figure: RunnerKind; action: ReactNode }) {
  return (
    <Card as="article" className={s.hero} aria-label={title}>
      <div className={s.top}>
        <div className={s.topText}>
          <h2 className={`t-disp ${s.stateTitle}`}>{title}</h2>
          <p className={s.muted}>{body}</p>
        </div>
        <Figure rest={figure} />
      </div>
      <div className={s.verdictActions}>{action}</div>
    </Card>
  );
}

function Rows({ rows, actions }: { rows: RowVM[]; actions: TodayActions }) {
  return rows.map((r) => (
    <Row
      key={r.key}
      icon={r.glyph ? undefined : r.icon}
      leading={r.glyph ? <WorkoutGlyph kind={r.glyph} /> : undefined}
      label={r.label}
      sub={r.sub}
      value={r.value}
      href={r.href}
      onClick={r.sheet ? () => actions.openSheet(r.sheet!) : r.onClick}
      data-track={r.track}
    />
  ));
}
