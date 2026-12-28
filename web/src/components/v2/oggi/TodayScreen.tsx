"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Button, Card, EmptyState, Icon, ProfileAvatar, Row, RunnerAnim, Skeleton, Stat, StatGroup, WorkoutGlyph } from "..";
import type { DisplayUnits } from "@/lib/settings";
import { sessionAnimationKind } from "@/lib/sessionVisuals";
import { SessionAnim } from "../RunnerAnim";
import { Moment } from "../Moment";
import { Ring, LineChart, ReliefChart } from "./Charts";
import { distanceFor, longDate, paceFor, paceUnit, primeMinutes, splitTitle } from "./model";
import { rememberTodayShape, TodaySkeleton } from "./TodaySkeleton";
import type { PostVM, RowVM, SessionVM, TodayActions, TodayVM, WeekDoneVM } from "./viewModel";
import s from "./oggi.module.css";

const EFFORT_WORD: Record<string, string> = { facile: "facile", giusta: "giusta", dura: "dura", troppo: "troppo" };
const BODY_WORD: Record<string, string> = { bene: "bene", stanco: "stanco", dolore: "dolore" };

/** The Oggi tab (mock-up oggi_pre, oggi_low, oggi_post, oggi_fatto, riposo): header with
 * the date and the greeting, then one of three states -- before the run, after it, or a
 * rest day -- and the rows below. Presentational: data and actions come in. */
export function TodayScreen({ vm, actions, avatarInitials }: { vm: TodayVM; actions: TodayActions; avatarInitials?: string }) {
  const greeting =
    vm.mode === "post" ? (
      <>
        <span className="t-ser">Bella</span> corsa.
      </>
    ) : vm.mode === "rest" && !vm.programsPaused ? (
      <>
        <span className="t-ser">Oggi</span> riposi.
      </>
    ) : (
      <>
        <span className="t-ser">{vm.firstName ? "Buongiorno," : "Buongiorno"}</span>
        {vm.firstName ? ` ${vm.firstName}` : ""}
      </>
    );
  const context = vm.mode === "post" && vm.post ? vm.post.context : vm.dateKey ? longDate(vm.dateKey) : " ";

  useEffect(() => {
    if (vm.dateKey && (vm.mode === "pre" || vm.mode === "rest")) rememberTodayShape(vm.dateKey, vm.mode);
  }, [vm.dateKey, vm.mode]);

  return (
    <div className={s.page}>
      <header className="ui-hd">
        <div>
          <div className="t-lbl">{context}</div>
          <h1 className="ui-hd-greet">{greeting}</h1>
        </div>
        <ProfileAvatar initials={avatarInitials} />
      </header>

      {vm.stale && (
        <p className={s.notice} role="status">
          <Icon name="alert" size={16} /> Alcuni dati dell’orologio non sono aggiornati.{" "}
          <Link href="/profile/orologio?from=%2Ftoday" data-track="today.stale-sync">
            Come aggiornarli
          </Link>
        </p>
      )}

      {vm.mode === "loading" && (
        <div className="ui-loading-placeholder" role="status" aria-label="Carico la seduta di oggi">
          <TodaySkeleton shape={vm.loadingShape} />
        </div>
      )}
      {vm.mode === "empty" && (
        <EmptyState
          title="Il primo passo è il tuo programma"
          body="Crea o importa una seduta per vederla qui."
          action={
            <Button href="/week/programs" data-track="today.empty-programs">
              Crea o importa
            </Button>
          }
        />
      )}

      {vm.mode === "pre" && <Before vm={vm} actions={actions} />}
      {vm.moment && <Moment key={vm.moment.id} id={vm.moment.id} figure="finish" title="Seduta fatta" text={vm.moment.text} />}
      {vm.mode === "post" && vm.post && <After post={vm.post} units={vm.units ?? "km"} weekDone={vm.weekDone} actions={actions} />}
      {vm.mode === "rest" && (vm.programsPaused ? (
        <EmptyState
          art="riposo"
          title="I tuoi programmi sono in pausa"
          body="Riattiva un programma per riportare le sue sedute in Oggi e nel calendario."
          action={<Button href="/week/programs" data-track="today.resume-programs">Riattiva un programma</Button>}
        />
      ) : <Rest vm={vm} />)}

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

      {vm.mode !== "loading" && vm.others.length > 0 && <Rows label="Anche oggi" rows={vm.others} actions={actions} />}
      {vm.mode !== "loading" && vm.mode !== "empty" && (
        <>
          {vm.checkinYesterday && vm.mode !== "post" && (
            <div className={s.cta}>
              <Button variant="secondary" onClick={() => actions.openSheet("checkin")} data-track="today.checkin-yesterday">
                Com’è andata ieri?
              </Button>
            </div>
          )}
          <Rows rows={vm.rows} actions={actions} />
          <div className={s.manual}>
            <button type="button" className={s.link} onClick={actions.addManual} data-track="today.manual-activity">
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
        </>
      )}
    </div>
  );
}

function Rows({ rows, label, actions }: { rows: RowVM[]; label?: string; actions: TodayActions }) {
  if (rows.length === 0) return null;
  return (
    <section className={s.rows} aria-label={label}>
      {label && <h2 className={`t-lbl ${s.rowsLabel}`}>{label}</h2>}
      {rows.map((r) => (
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
      ))}
    </section>
  );
}

/* ------------------------------------------------------------ before the run */

function Before({ vm, actions }: { vm: TodayVM; actions: TodayActions }) {
  const r = vm.readiness;
  return (
    <>
      {r && (
        <Card href="/forma/prontezza" variant={r.low ? "warn" : "default"} data-track="today.readiness" aria-label={`Prontezza ${r.score ?? "non disponibile"}: ${r.title}`}>
          <div className={s.readiness}>
            <Ring value={r.score} size={60} stroke={7} label={`Prontezza ${r.score ?? "non disponibile"} su 100`} />
            <div className={s.readinessText}>
              <div className="t-lbl">Prontezza</div>
              <div className={s.b15}>{r.title}</div>
              <div className={s.tiny}>{r.detail}</div>
            </div>
            <Icon name="chev" size={16} />
          </div>
        </Card>
      )}

      {vm.proposal && (
        <>
          <div className={s.proposal}>
            <div className={s.b15}>
              <Icon name="alert" size={16} /> Ti propongo di adattarla
            </div>
            <p className={s.tiny}>{vm.proposal.detail} Non usa ritocchi.</p>
          </div>
          <div className={s.cta}>
            <Button busy={actions.proposalBusy} busyLabel="Adatto…" onClick={actions.applyProposal} data-track="today.proposal-apply">
              {vm.proposal.label}
            </Button>
            <Button variant="ghost" onClick={actions.keepSession} data-track="today.proposal-keep">
              Tengo la seduta
            </Button>
          </div>
        </>
      )}

      {vm.session && <SessionCard session={vm.session} preparing={!!vm.proposal} openSheet={actions.openSheet} />}

      {vm.session && !vm.proposal && !vm.session.done && (
        <div className={s.cta}>
          <Button variant="secondary" onClick={() => actions.openSheet("sposta")} data-track="today.move-or-adapt">
            Sposta o adatta
          </Button>
        </div>
      )}
    </>
  );
}

function titleSize(text: string): number {
  if (text.length <= 9) return 52;
  if (text.length <= 13) return 42;
  return 34;
}

function SessionCard({ session, preparing, openSheet }: { session: SessionVM; preparing: boolean; openSheet: TodayActions["openSheet"] }) {
  const [line1, line2] = splitTitle(session.title);
  const animation = session.animation ?? sessionAnimationKind({ ...session, sport: session.sport ?? (session.running ? "running" : session.kicker.replace(/^Oggi,\s*/i, "")) });
  const gesture = session.done ? "celebrate" : preparing && session.running ? "laces" : null;
  const size = Math.min(titleSize(line1), line2 ? titleSize(line2) : 52);
  const sport = session.sport ?? "running";
  const distance = distanceFor(sport, session.km, session.units);
  const unit = paceUnit(sport, session.units);
  const paceLabel = `${session.repeats && unit !== "/100 m" ? "ritmo rip." : "ritmo"}${unit === "/km" ? "" : ` ${unit}`}`;
  const stats = [
    session.minutes > 0 && <Stat key="d" value={primeMinutes(session.minutes)} label="durata" />,
    session.km > 0 && <Stat key="k" value={distance.value} label={distance.unit} />,
    session.pace && <Stat key="p" value={session.pace} label={paceLabel} />,
  ].filter(Boolean);
  return (
    <Card as="article" aria-labelledby="today-session-title">
      <div className={s.hero}>
        <div className={s.heroText}>
          <div className="t-lbl">{session.kicker}</div>
          <h2 id="today-session-title" className={s.heroTitle} style={{ fontSize: size }}>
            <Link href={session.href} data-track="today.open-session" className={s.heroLink}>
              <span className="t-disp">{line1}</span>
              {line2 && <span className={`t-disp ${s.accent}`}>{line2}</span>}
            </Link>
          </h2>
        </div>
        <div className={s.figure} data-fig={gesture ? undefined : animation}>
          {gesture ? <RunnerAnim kind={gesture} ground={false} /> : <SessionAnim kind={animation} ground={false} compact />}
        </div>
      </div>
      {session.done && (
        <p className={s.done}>
          <Icon name="check" size={16} /> Fatta
        </p>
      )}
      {stats.length > 0 && (
        <div className={s.mt}>
          <StatGroup columns={stats.length}>{stats}</StatGroup>
        </div>
      )}
      {session.phases.length > 1 && (
        <>
          <div className={s.mt}>
            <ReliefChart phases={session.phases} label="Profilo della seduta: trascina per leggere le fasi, Invio per l’elenco" onOpen={() => openSheet("fasi")} />
          </div>
          <div className={s.hint}>
            <Icon name="spark" size={12} /> Trascina sul grafico, tocca per le fasi
          </div>
        </>
      )}
      {session.phases.length <= 1 && session.description && <p className={s.tiny}>{session.description}</p>}
      {session.watch && (
        <button type="button" className={s.watch} data-state={session.watch.state} onClick={() => openSheet("garmin_stato")} data-track="today.watch-state">
          <Icon name={session.watch.state === "failed" ? "alert" : "watch"} size={16} />
          <span>{session.watch.line}</span>
        </button>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------ after the run */

function After({ post, units, weekDone, actions }: { post: PostVM; units: DisplayUnits; weekDone: WeekDoneVM | null; actions: TodayActions }) {
  const sport = post.sport ?? "running";
  const pace = (secPerKm: number) => paceFor(sport, secPerKm, units);
  const router = useRouter();
  const ck = post.checkin;
  const weekComplete = ck ? weekDone : null;
  const runner = ck?.body === "stanco" || ck?.body === "dolore" ? "recover" : ck ? "celebrate" : "drink";
  const showRunner = !post.loading && !weekComplete;
  return (
    <>
      <Card aria-label={`Corsa di oggi: ${post.verdict}`}>
        <div className={s.verdict}>
          <div className={s.verdictLead}>
            {post.ring != null || post.loading ? (
              <Ring value={post.ring} size={86} stroke={8} sub={post.ringSub} label={post.ring == null ? "Durata rispetto al piano non disponibile" : `${post.ring}% del tempo previsto`} />
            ) : showRunner ? (
              <RunnerAnim kind={runner} width={64} />
            ) : (
              <Icon name="check" size={28} />
            )}
          </div>
          <div className={s.verdictText}>
            {post.loading ? <Skeleton height={36} width="min(160px, 100%)" radius={8} /> : <div className={`t-disp ${s.accent} ${s.verdictTitle}`}>{post.verdict}</div>}
            {ck ? (
              <div className={s.checkDone}>
                <Icon name="check" size={16} /> Check-in fatto: {ck.effort ? EFFORT_WORD[ck.effort] : BODY_WORD[ck.body]}
              </div>
            ) : (
              post.verdictText && <p className={s.tiny}>{post.verdictText}</p>
            )}
          </div>
          {!weekComplete && post.ring != null && (
            <div className={s.verdictArt}>
              {showRunner && <RunnerAnim kind={runner} />}
            </div>
          )}
        </div>
      </Card>

      {!ck && post.pace && (
        <Card aria-label="Ritmo della corsa">
          <div className={s.spread}>
            <div className="t-lbl">Ritmo</div>
            {post.pace.avg && (
              <div className={`t-num ${s.avg}`}>
                media <span className="t-brand-text">{post.pace.avg}</span>
              </div>
            )}
          </div>
          <div className={s.mt}>
            <LineChart
              values={post.pace.values}
              height={130}
              invert
              min={Math.min(...post.pace.values, post.pace.band?.[1] ?? Infinity) - 10}
              max={Math.max(...post.pace.values, post.pace.band?.[0] ?? -Infinity) + 10}
              band={post.pace.band ? [post.pace.band[0], post.pace.band[1], `fascia ${pace(post.pace.band[1])}–${pace(post.pace.band[0])}`] : null}
              xLabels={["0′", `${Math.round(post.pace.minutes)}′`]}
              format={(v, i) => `${Math.round((i / Math.max(1, post.pace!.values.length - 1)) * post.pace!.minutes)}′  ${pace(v)}${paceUnit(sport, units)}`}
              label="Ritmo minuto per minuto: trascina per leggerlo, Invio per l’analisi"
              onOpen={() => router.push(post.href)}
            />
          </div>
          <div className={s.hint}>
            <Icon name="spark" size={12} /> Trascina per il ritmo minuto per minuto
          </div>
        </Card>
      )}

      {!ck && (
        <div className={s.cta}>
          <Button onClick={() => actions.openSheet("checkin")} data-track="today.checkin">
            Com’è andata?
          </Button>
        </div>
      )}

      {ck && (
        <div className={s.cta}>
          <Button variant="ghost" href={post.href} data-track="today.open-run" inline>
            Analisi della corsa
          </Button>
        </div>
      )}

      {weekComplete && (
        <Card href="/today/festa" data-track="today.week-complete" aria-label="Settimana completa">
          <div className={s.weekComplete}>
            <div className={s.weekArt}><RunnerAnim kind="finish" /></div>
            <div className={s.weekText}>
              <div className="t-lbl">Settimana completa</div>
              <div className={s.b15}>
                {weekComplete.done} di {weekComplete.planned} sedute, {primeMinutes(weekComplete.minutes)}
              </div>
            </div>
            <Icon name="chev" size={16} />
          </div>
        </Card>
      )}
    </>
  );
}

/* ------------------------------------------------------------ rest day */

function Rest({ vm }: { vm: TodayVM }) {
  return (
    <Card aria-labelledby="today-rest-title">
      <div className={s.rest}>
        <div>
          <h2 id="today-rest-title" className={`t-disp ${s.restTitle}`}>
            Riposo
          </h2>
          <p className={s.tiny}>{vm.restText}</p>
        </div>
        <div className={s.restArt}>
          <SessionAnim kind="riposo" />
        </div>
      </div>
    </Card>
  );
}
