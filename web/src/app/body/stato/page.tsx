"use client";
import { CalendarIcon, CheckIcon, WatchIcon } from "@/components/Icons";
import { PulseIcon as ScreenSymbol } from "@/components/Icons";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton, SlideUp } from "@/components/motion/primitives";
import { ChevronRight } from "@/components/Icons";
import { useMountOnce } from "@/lib/motion";
import { useCalendarAccess } from "@/lib/guards";
import { useBodyToday, useDayVerdict, useDayVerdictNarrative, useRaceGoal, useUpdateSession, useWeekWorkouts } from "@/lib/queries";
import { shiftDateKey, toDateKey, workoutsToSessions } from "@/lib/sessionVisuals";
import { countdownLabel, goalTitle } from "@/lib/raceGoal";
import { isRepeatBlock, type DayVerdict, type DaySignal, type SessionStep, type TrainingSession } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

const SEVERITY_STYLE: Record<string, { background: string; color: string; label: string }> = {
  forte: { background: "var(--rosa-avviso)", color: "var(--rosso-testo)", label: "forte" },
  moderato: { background: "var(--sabbia-chip)", color: "var(--inchiostro-70)", label: "moderato" },
  info: { background: "var(--sabbia-chip)", color: "var(--inchiostro-70)", label: "nota" },
};

const STATE_HEADER: Record<string, { background: string; border: string; color: string; overline: string; badgeBg: string; badgeColor: string }> = {
  pronto: { background: "var(--crema-card)", border: "1px solid var(--verde-tratto)", color: "var(--inchiostro)", overline: "puoi allenarti", badgeBg: "var(--verde)", badgeColor: "var(--verde-testo)" },
  cauto: { background: "var(--crema-card)", border: "1px solid var(--giallo)", color: "var(--inchiostro)", overline: "si può, con giudizio", badgeBg: "var(--giallo)", badgeColor: "var(--giallo-testo)" },
  scarico: { background: "var(--crema-card)", border: "1px solid var(--corallo)", color: "var(--inchiostro)", overline: "oggi meglio di no", badgeBg: "var(--corallo)", badgeColor: "var(--corallo-testo)" },
  sconosciuto: { background: "var(--crema-card)", border: "1px solid var(--line)", color: "var(--inchiostro)", overline: "dati mancanti", badgeBg: "var(--sabbia-chip)", badgeColor: "var(--inchiostro-70)" },
};

/** Drop one repetition from a session -- the "tienila, ma più morbida" edit.
 *
 * Deliberately the smallest possible change to the file: a repeat block loses one rep,
 * and a session written as loose interval steps loses its last effort. Anything cleverer
 * would be the app rewriting a workout it did not author. */
function softenSession(session: TrainingSession): TrainingSession {
  const steps: SessionStep[] = [];
  let dropped = false;
  for (const item of session.steps) {
    if (!dropped && isRepeatBlock(item) && item.reps > 2) {
      steps.push({ ...item, reps: item.reps - 1 });
      dropped = true;
      continue;
    }
    steps.push(item);
  }
  if (dropped) return { ...session, steps };

  const lastEffort = [...session.steps].reverse().find((item) => !isRepeatBlock(item) && item.type === "interval");
  if (!lastEffort) return session;
  return { ...session, steps: session.steps.filter((item) => item !== lastEffort) };
}

/** The title an easy version of this session should carry, in its own sport.
 *
 * Keeping the sport is the point: the first version of this rewrote a strength session
 * into "Fondo facile" and left `sport: strength_training` on it -- a run, in the gym,
 * according to the file. An easy day is a lighter version of the same thing, not a
 * different sport. */
const EASY_TITLE: Record<string, string> = {
  running: "Fondo facile",
  cycling: "Pedalata facile",
  swimming: "Nuotata facile",
  strength_training: "Forza leggera",
};

const EASY_MINUTES = 40;

function easySession(session: TrainingSession): TrainingSession {
  return {
    ...session,
    title: EASY_TITLE[session.sport] ?? "Seduta leggera",
    // What it replaced, kept in the file: the plan should still show what today was
    // supposed to be, or a week later nobody can tell a swapped day from a written one.
    description: `al posto di "${session.title}", giornata storta`,
    steps: [{ type: "interval", duration_type: "time", duration_value: EASY_MINUTES }],
  };
}

/** Screen "Stato del giorno": the verdict, the measurements behind it, and -- when the
 * answer is not "do the session as written" -- one tap to apply the alternative.
 *
 * It proposes; it never rewrites the plan on its own. The button below is the only
 * thing that changes anything, which is also why every signal is shown with its figure:
 * the user is the one deciding.
 */
export default function DayStatePage() {
  const animate = useMountOnce("body-stato");
  const router = useRouter();
  const access = useCalendarAccess();
  const bodyQuery = useBodyToday();
  const todayKey = toDateKey(new Date());
  const [applied, setApplied] = useState<string | null>(null);

  const liveMode = !access.plan && access.garminConnected;
  const workoutsQuery = useWeekWorkouts(new Date(), liveMode);
  const sessions = useMemo(
    () => (access.plan ? access.plan.sessions : workoutsToSessions(workoutsQuery.data?.workouts ?? [])),
    [access.plan, workoutsQuery.data]
  );

  const todaySession = sessions.find((s) => s.date === todayKey) ?? null;
  // Only a plan session can be rewritten; a live Garmin entry has no id here.
  const todayId = access.plan ? todaySession?.id ?? null : null;
  const { goal } = useRaceGoal(access.plan, access.ready);

  const ready = access.ready && (!liveMode || !workoutsQuery.isPending);
  const verdictQuery = useDayVerdict(todaySession, goal, ready);
  const narrativeQuery = useDayVerdictNarrative(todaySession, goal, ready && !!verdictQuery.data);
  const updateSession = useUpdateSession();

  const verdict = verdictQuery.data;
  useScreenReady(!!verdict || verdictQuery.isError);

  /** The three edits the alternatives can ask for. Only a plan session can be rewritten
   * -- a live Garmin calendar entry has no steps here to soften, so that case offers
   * the advice without the button. */
  function applyAlternative(v: DayVerdict) {
    if (!v.alternative || !todayId) return;
    if (v.alternative.kind === "reschedule") {
      updateSession(todayId, (s) => ({ ...s, date: shiftDateKey(s.date, 1) }));
    } else if (v.alternative.kind === "soften") {
      updateSession(todayId, softenSession);
    } else if (v.alternative.kind === "easy") {
      updateSession(todayId, easySession);
    } else if (v.alternative.kind === "rest") {
      // A rest day is the absence of a session, so the session moves out of today
      // rather than being deleted: nothing is lost, it is just not today's problem.
      updateSession(todayId, (s) => ({ ...s, date: shiftDateKey(s.date, 1) }));
    }
    setApplied(v.alternative.kind);
  }

  const header = STATE_HEADER[verdict?.state ?? "sconosciuto"] ?? STATE_HEADER.sconosciuto;

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/today" />
          <h1 style={{ font: "600 20px/1.1 var(--font-sans)", letterSpacing: "-.02em", margin: 0 }}>
            <ScreenSymbol className="heading-symbol" aria-hidden="true" />
            Stato del giorno
          </h1>
        </div>
        {goal && (
          <span className="badge font-mono">
            {countdownLabel(goal)}
          </span>
        )}
      </div>

      {verdictQuery.isPending || !verdict ? (
        <div className="stack">
          <Skeleton height={150} radius={20} />
          <Skeleton height={90} radius={20} />
        </div>
      ) : (
        <>
          <SlideUp
            active={animate}
            delayMs={80}
            className="card"
            style={{
              background: header.background,
              border: header.border,
              color: header.color,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span
                className="badge"
                style={{
                  background: header.badgeBg,
                  color: header.badgeColor,
                }}
              >
                {header.overline}
              </span>
            </div>
            <p style={{ font: "700 24px/1.2 var(--font-sans)", letterSpacing: "-.02em", margin: "12px 0 0" }}>{verdict.headline}</p>
            <p className="font-serif-italic" style={{ fontSize: 15, lineHeight: 1.4, margin: "10px 0 0", color: "var(--ink-2)" }}>
              {/* Without a model the narrative falls back to the headline: never say it twice. */}
              {narrativeQuery.data?.text && narrativeQuery.data.text.trim() !== verdict.headline.trim()
                ? narrativeQuery.data.text
                : "Guarda i segnali qui sotto: sono le misure di stanotte, confrontate con le tue."}
            </p>
          </SlideUp>

          {!verdict.has_data && (
            <SlideUp active={animate} delayMs={140} className="card">
              <p className="card-title">Stanotte non ho letture</p>
              <p className="card-text font-serif-italic">
                Senza sonno e HRV non ho niente da leggere, e preferisco dirtelo invece di
                inventarmi un giudizio. Se hai indossato l&apos;orologio, sincronizzalo e torna qui.
              </p>
            </SlideUp>
          )}

          {verdict.signals.length > 0 && <SignalList signals={verdict.signals} animate={animate} />}

          {verdict.has_data && verdict.signals.length === 0 && (
            <SlideUp active={animate} delayMs={160} className="card">
              <p className="card-title">Nessun segnale fuori posto</p>
              <p className="card-text font-serif-italic">
                Sonno, HRV, frequenza a riposo e stress sono tutti dentro le tue medie.
              </p>
            </SlideUp>
          )}

          <SessionBlock verdict={verdict} animate={animate} />

          {verdict.alternative && (
            <SlideUp active={animate} delayMs={260} className="card stack">
              <div>
                <p className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0 }}>
                  in alternativa
                </p>
                <p style={{ font: "600 17px/1.25 var(--font-sans)", margin: "8px 0 0" }}>{verdict.alternative.label}</p>
                <p className="card-text font-serif-italic" style={{ fontSize: 14.5 }}>
                  {verdict.alternative.detail}
                </p>
                {verdict.phase && (
                  <p className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)", margin: "8px 0 0" }}>
                    {goal ? `${goalTitle(goal)} ${countdownLabel(goal)} · ${verdict.phase}` : verdict.phase}
                  </p>
                )}
              </div>

              {applied ? (
                <div className="notice" data-tone="ok">
                  <p>Fatto, il piano è aggiornato.</p>
                </div>
              ) : todayId ? (
                <button data-track="body.stato.applyalternative"
                  type="button"
                  onClick={() => applyAlternative(verdict)}
                  className="btn"
                  data-variant="primary"
                  data-block
                >
                  <CheckIcon className="action-symbol" aria-hidden="true" />Applica al piano
                </button>
              ) : (
                <p className="field-hint" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: 0, lineHeight: 1.4 }}>
                  Questa seduta arriva dal calendario Garmin, non dal piano: la modifica te la
                  lascio fare da Settimana.
                </p>
              )}
            </SlideUp>
          )}

          {/* The alternative is chosen by phase -- base, build, peak, taper -- and with
              no race there is no phase, so it falls back to a generic easy day. Saying
              so where the weaker proposal is, rather than as a banner somewhere else. */}
          {!goal && (access.plan || access.garminConnected) && (
            <SlideUp active={animate} delayMs={300}>
              <ul className="list">
                <li>
                  <Link data-track="body.stato.settings-goal" href="/week/goals" className="row">
                    <span className="row-main">
                      <span className="row-title">Non so per che gara ti alleni</span>
                      <span className="row-meta font-serif-italic">
                        Con una data e una distanza so a che punto della preparazione sei, e l&apos;alternativa
                        che ti propongo cambia di conseguenza.
                      </span>
                    </span>
                    <span className="row-end"><ChevronRight size={18} /></span>
                  </Link>
                </li>
              </ul>
            </SlideUp>
          )}

          <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: "8px 0 0", lineHeight: 1.45 }}>
            Ogni numero qui sopra è una misura del tuo orologio confrontata con la tua media:
            puoi rifarlo a mano. Orientamento sportivo generale, non un consiglio clinico.
          </p>

          {bodyQuery.data && (
            <button data-track="body.stato.router-push"
              type="button"
              onClick={() => router.push("/body")}
              className="btn"
              data-block
            >
              Vedi tutti i dati del corpo
            </button>
          )}
        </>
      )}
    </div>
  );
}

function SignalList({ signals, animate }: { signals: DaySignal[]; animate: boolean }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <WatchIcon className="action-symbol" aria-hidden="true" />Cosa ho letto
        </h2>
      </div>
      <ul className="list">
        {signals.map((signal, i) => {
          const style = SEVERITY_STYLE[signal.severity] ?? SEVERITY_STYLE.info;
          return (
            <SlideUp
              key={signal.key}
              active={animate}
              delayMs={160 + i * 50}
              as="li"
              row
              className="row"
              style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <span className="row-title">{signal.label}</span>
                <span className="badge" style={{ background: style.background, color: style.color }}>
                  {style.label}
                </span>
              </div>
              <p className="font-mono row-meta" style={{ fontSize: 12, margin: 0 }}>{signal.detail}</p>
            </SlideUp>
          );
        })}
      </ul>
    </section>
  );
}

const DEMAND_LABEL: Record<string, string> = {
  riposo: "riposo",
  facile: "facile",
  medio: "impegno medio",
  duro: "seduta di qualità",
};

function SessionBlock({ verdict, animate }: { verdict: DayVerdict; animate: boolean }) {
  return (
    <SlideUp active={animate} delayMs={220} className="card" style={{ background: "var(--surface-sunk)" }}>
      <p className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0 }}>
        <CalendarIcon className="action-symbol" aria-hidden="true" />oggi in programma
      </p>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginTop: 7 }}>
        <p className="card-title">
          {verdict.session_title ?? "Niente, è un giorno di riposo"}
        </p>
        {verdict.session_demand && (
          <span className="font-mono" style={{ fontSize: 12.5, color: "var(--ink-2)", flex: "none" }}>
            {DEMAND_LABEL[verdict.session_demand] ?? verdict.session_demand}
          </span>
        )}
      </div>
    </SlideUp>
  );
}
