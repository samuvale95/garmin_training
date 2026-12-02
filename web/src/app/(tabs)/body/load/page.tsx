"use client";
import { PulseIcon } from "@/components/Icons";

import { PageHeader } from "@/components/PageHeader";
import { SlideUp, WordIn } from "@/components/motion/primitives";
import { useMountOnce } from "@/lib/motion";
import { numberToItalianWords } from "@/lib/format";
import { FitnessFatigueCard } from "@/components/FitnessFatigueCard";
import { AerobicEfficiencyCard } from "@/components/AerobicEfficiencyCard";
import { useAerobicEfficiency, useAthleteLevel, useBodyLoad, useFitnessFatigue, usePlanQuery } from "@/lib/queries";
import { isoWeekNumber, sessionDistanceKm, toDateKey } from "@/lib/sessionVisuals";
import { countdownLabel, goalTitle } from "@/lib/raceGoal";
import { useScreenReady } from "@/lib/useScreenReady";

const ROW_HEIGHT = 100;

/** A week as the chart draws it: what Garmin recorded ("fatto", null for a week not
 * run yet) alongside what the plan asks for ("previsto"). */
interface ChartWeek {
  week_start: string;
  completed_load: number | null;
  in_progress: boolean;
  plannedKm: number;
}

function loadState(ratio: number | null): { label: string; caption: string } {
  if (ratio == null) return { label: "—", caption: "" };
  if (ratio > 1.5) return { label: "A rischio", caption: "il carico sale troppo in fretta" };
  if (ratio > 1.1) return { label: "Produttivo", caption: "il carico paga: forma in salita" };
  if (ratio >= 0.8) return { label: "Mantenimento", caption: "il carico regge la forma attuale" };
  return { label: "In calo", caption: "il carico è sceso, la forma può calare" };
}

/** The charted weeks the plan actually reaches: the trailing ones it says nothing
 * about are dropped. Those are the two "previsto" weeks appended past the end of a
 * file -- an empty bar there means the plan stops, not a rest week, and reading it as
 * one is how a caption ends up announcing a −100% scarico that nobody planned. */
function coveredWeeks(weeks: ChartWeek[]): ChartWeek[] {
  const lastCovered = weeks.reduce((last, w, i) => (w.plannedKm > 0 ? i + 1 : last), 0);
  return weeks.slice(0, lastCovered);
}

/** Everything the screen says in prose, counted off the weeks it actually draws.
 *
 * This copy used to be fixed -- "Stai salendo", "Tre settimane in crescita e una di
 * scarico in arrivo" -- and stayed on screen whatever the numbers said, so it was
 * wrong for anyone whose plan wasn't the one the mockup was drawn from. Nothing is
 * claimed here that isn't read out of `weeks`.
 *
 * The trend comes off the planned series: it exists for every week, including the
 * ones not run yet, and it is the plan's own shape -- which is what this screen is
 * about. The completed series can't carry it, being Garmin's training-load score
 * rather than kilometres. A trailing deload week is held out of the streak and called
 * out separately: a scarico is the plan working, not the trend reversing. */
function loadStory(weeks: ChartWeek[]): {
  headline: string;
  caption: string;
  deload: { weekStart: string; dropPct: number } | null;
} {
  const covered = coveredWeeks(weeks);

  // A last week meaningfully lighter than the ones before it is the plan's scarico.
  const prior = covered.slice(0, -1);
  const last = covered[covered.length - 1];
  const avgPrior = prior.reduce((sum, w) => sum + w.plannedKm, 0) / (prior.length || 1);
  const deload =
    last && avgPrior > 0 && last.plannedKm < avgPrior * 0.7
      ? { weekStart: last.week_start, dropPct: Math.round((1 - last.plannedKm / avgPrior) * 100) }
      : null;

  const planned = (deload ? prior : covered).map((w) => w.plannedKm);

  // Weeks with no planned km are holes, not a flat line: "stabile" needs at least three
  // real weeks to say so, otherwise two zero weeks read as a steady plan.
  const real = planned.filter((km) => km > 0);
  if (real.length < 2) {
    return {
      headline: "Ancora poco da leggere",
      caption: "Servono un paio di settimane di piano prima che l'andamento del carico voglia dire qualcosa.",
      deload,
    };
  }

  // Length of the run of weeks at the end that keep moving the same way. A 5% band
  // counts as flat: two weeks apart by 300 m are the same week, not a trend.
  const direction = (a: number, b: number) => (b > a * 1.05 ? 1 : b < a * 0.95 ? -1 : 0);
  const lastDirection = direction(planned[planned.length - 2], planned[planned.length - 1]);
  let streak = 0;
  for (let i = planned.length - 1; i > 0 && direction(planned[i - 1], planned[i]) === lastDirection; i--) streak++;

  const trend =
    lastDirection === 1
      ? { headline: "Stai salendo", phrase: `${numberToItalianWords(streak + 1)} settimane in crescita` }
      : lastDirection === -1
        ? { headline: "Stai calando", phrase: `${numberToItalianWords(streak + 1)} settimane in calo` }
        : real.length >= 3
          ? { headline: "Sei stabile", phrase: "il volume tiene la stessa quota" }
          : { headline: "Ancora poco da leggere", phrase: "due settimane simili non fanno ancora un andamento" };

  const scarico = deload ? ` e una di scarico in arrivo, −${deload.dropPct}%` : "";
  return {
    headline: trend.headline,
    caption: `${trend.phrase}${scarico}. È la forma del tuo piano.`,
    deload,
  };
}

/** The italic line under the acute:chronic dial. 0.8-1.3 is the commonly cited
 * comfortable band; outside it the line says which side, and never that being
 * outside it is fine -- which is what the previous fixed copy said, unconditionally. */
function acwrNote(ratio: number | null): string {
  if (ratio == null) return "Garmin non ha ancora un rapporto acuto su cronico per queste settimane.";
  if (ratio > 1.5) return "Molto sopra la fascia comoda (0,8–1,3): è la zona in cui il rischio di infortunio sale.";
  if (ratio > 1.3) return "Sopra la fascia comoda (0,8–1,3). Ci si passa in un blocco di costruzione, non ci si resta.";
  if (ratio >= 0.8) return "Dentro la fascia comoda (0,8–1,3): il carico recente è in linea con la tua media.";
  return "Sotto la fascia comoda (0,8–1,3): stai facendo meno della tua media delle ultime settimane.";
}

export default function LoadPage() {
  const animate = useMountOnce("body-load");
  const { data, isLoading } = useBodyLoad();
  const { data: ffData } = useFitnessFatigue(60);
  const { data: athleteLevel } = useAthleteLevel();
  const { data: aeData } = useAerobicEfficiency(90);
  // The plan drives every "previsto" bar and the whole trend story, so the screen waits
  // for it to come back out of localStorage too: reading it before hydration would show
  // a plan-less "ancora poco da leggere" for a beat, to someone who has a plan.
  const { data: plan, isHydrated } = usePlanQuery();
  const isPending = isLoading || !isHydrated;
  useScreenReady(!isPending);

  function plannedKmForWeek(start: Date): number {
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return (plan?.sessions ?? [])
      .filter((s) => s.date >= toDateKey(start) && s.date <= toDateKey(end))
      .reduce((sum, s) => sum + sessionDistanceKm(s), 0);
  }

  const pastWeeks = (data?.weeks ?? []).map((week) => ({
    ...week,
    plannedKm: plannedKmForWeek(new Date(week.week_start)),
  }));

  // Garmin only ever reports completed/in-progress weeks -- the design's chart also
  // shows the plan's next couple of weeks ("previsto") with no "fatto" bar yet, so
  // those are appended purely from the client-side plan, never from the backend.
  const futureWeeks: ChartWeek[] = [];
  if (pastWeeks.length > 0) {
    const lastStart = new Date(pastWeeks[pastWeeks.length - 1].week_start);
    for (let i = 1; i <= 2; i++) {
      const start = new Date(lastStart);
      start.setDate(lastStart.getDate() + 7 * i);
      futureWeeks.push({ week_start: toDateKey(start), completed_load: null, in_progress: false, plannedKm: plannedKmForWeek(start) });
    }
  }

  const weeks: ChartWeek[] = [...pastWeeks, ...futureWeeks];

  // Each series is scaled against its own maximum, never against the other's. The two
  // are different quantities that only look comparable: "fatto" is Garmin's acute
  // training-load score (a unitless number in the hundreds), "previsto" is kilometres
  // off the plan. Sharing one axis made a normal week's load tower over the planned
  // bar next to it and turned the pair into a comparison that means nothing. Each bar
  // now says "this week against your biggest week in *this* series", which is the only
  // reading the data supports.
  const maxLoad = Math.max(1, ...weeks.map((w) => w.completed_load ?? 0));
  const maxPlanned = Math.max(1, ...weeks.map((w) => w.plannedKm));

  const { headline, caption, deload } = loadStory(weeks);
  const plannedAhead = futureWeeks.reduce((sum, w) => sum + w.plannedKm, 0);

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          {/* The tabs layout already shows the brand; a second mark read as a doubled header. */}
          <PageHeader backHref="/body" />
          <span className="detail-caption">
            {weeks.length > 0 ? `carico · ${weeks.length} settimane` : "carico"}
          </span>
        </div>
      </div>

      {isPending ? (
        <p className="card-text">Carico i dati…</p>
      ) : (
        <>
          <WordIn active={animate} as="h1" className="page-title" style={{ fontSize: 30 }}>
            <PulseIcon className="heading-symbol" aria-hidden="true" />{headline}
          </WordIn>
          <p className="page-sub font-serif-italic" style={{ margin: 0 }}>{caption}</p>

          {/* Where this sits relative to the race, when the plan states one. A label on
              the calendar, not a verdict on the shape above it -- the two are computed
              from different things and are allowed to disagree. */}
          {plan?.goal && plan.goal.phase !== "gara passata" && (
            <p className="font-mono card-meta" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: 0 }}>
              {goalTitle(plan.goal)} {countdownLabel(plan.goal)}
              {plan.goal.phase && ` · ${plan.goal.phase}`}
            </p>
          )}

          <SlideUp active={animate} delayMs={150} className="card stack">
            {/* Two rows, one scale each: the Garmin load score and the planned km are
                different units, and side-by-side bars invited comparing their heights. */}
            {([
              { label: "Fatto · carico Garmin", unit: "", color: "var(--accent)", value: (w: ChartWeek) => w.completed_load ?? 0, max: maxLoad },
              { label: "Previsto · km del piano", unit: "km", color: "var(--ink-3)", value: (w: ChartWeek) => w.plannedKm, max: maxPlanned },
            ] as const).map((row) => (
              <div key={row.label}>
                <p style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-2)", margin: "0 0 8px" }}>
                  <PulseIcon className="action-symbol" aria-hidden="true" />{row.label}
                </p>
                <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: ROW_HEIGHT / 2 + 22 }}>
                  {weeks.map((week) => {
                    const val = row.value(week);
                    const barHeight = Math.round((val / (row.max || 1)) * (ROW_HEIGHT / 2));
                    const displayVal = val > 0 ? `${Math.round(val)}` : "—";
                    return (
                      <div key={week.week_start} style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center", gap: 4, height: "100%" }}>
                        <span className="font-mono" style={{ fontSize: 12, color: val > 0 ? "var(--ink-2)" : "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
                          {displayVal}
                        </span>
                        <div
                          className={week.in_progress ? "anim-bar-settle" : undefined}
                          title={`${row.label}: ${displayVal}${row.unit ? ` ${row.unit}` : ""}`}
                          style={{
                            width: "100%",
                            height: Math.max(val > 0 ? 4 : 2, barHeight),
                            background: val > 0 ? row.color : "var(--surface-sunk)",
                            borderRadius: "4px 4px 0 0",
                            transformOrigin: "bottom",
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            <div style={{ display: "flex", gap: 8 }}>
              {weeks.map((week) => {
                const weekNumber = isoWeekNumber(new Date(week.week_start));
                return (
                  <p
                    key={week.week_start}
                    className="font-mono"
                    style={{ flex: 1, textAlign: "center", fontSize: 12, color: week.in_progress ? "var(--ink)" : "var(--ink-2)", fontWeight: week.in_progress ? 700 : 400, margin: 0 }}
                  >
                    S{weekNumber}
                  </p>
                );
              })}
            </div>
            <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0 }}>
              Ogni riga è alta rispetto alla propria settimana migliore.
            </p>
            {deload && (
              <p style={{ fontSize: 12, color: "var(--ink-2)", margin: 0 }}>
                settimana {isoWeekNumber(new Date(deload.weekStart))} è lo scarico: −{deload.dropPct}% di km previsti
              </p>
            )}
          </SlideUp>

          <div className="stats" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
            <SlideUp active={animate} delayMs={250} className="card stat" style={{ background: "var(--verde)", color: "var(--verde-testo)" }}>
              <span className="stat-label" style={{ color: "var(--verde-testo)" }}>Stato</span>
              <span className="stat-value" style={{ fontSize: 20 }}>{loadState(data?.acute_chronic_ratio ?? null).label}</span>
              <span style={{ fontSize: 12, color: "var(--verde-testo)" }}>{loadState(data?.acute_chronic_ratio ?? null).caption}</span>
            </SlideUp>
            <SlideUp active={animate} delayMs={280} className="card stat">
              <span className="stat-label">VO₂ max</span>
              <span className="stat-value font-mono">{data?.vo2max ?? "—"}</span>
            </SlideUp>
          </div>

          <SlideUp active={animate} delayMs={320} className="card" style={{ background: "var(--giallo)", color: "var(--giallo-testo)" }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
              <p style={{ fontSize: 12, fontWeight: 600, margin: 0 }}>Acuto su cronico</p>
              <p className="font-mono" style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{data?.acute_chronic_ratio?.toFixed(2) ?? "—"}</p>
            </div>
            {data?.acute_chronic_ratio != null && (
              <div style={{ position: "relative", height: 4, borderRadius: 100, background: "rgba(31,51,16,.15)", marginTop: 12 }}>
                <div
                  style={{
                    position: "absolute",
                    top: -3,
                    width: 10,
                    height: 10,
                    borderRadius: "50%",
                    background: "var(--giallo-testo)",
                    left: `calc(${Math.min(100, Math.max(0, (data.acute_chronic_ratio / 2) * 100))}% - 5px)`,
                  }}
                />
              </div>
            )}
            <p className="font-serif-italic" style={{ fontSize: 13.5, margin: "12px 0 0", color: "var(--giallo-testo)" }}>
              {acwrNote(data?.acute_chronic_ratio ?? null)}
            </p>
          </SlideUp>

          {ffData && (
            <FitnessFatigueCard data={ffData} animate={animate} technical={(athleteLevel?.level ?? 2) >= 3} />
          )}

          {aeData && (
            <AerobicEfficiencyCard data={aeData} animate={animate} />
          )}

          {plannedAhead > 0 && (
            <SlideUp active={animate} delayMs={380} className="font-serif-italic" style={{ fontSize: 15, color: "var(--ink-2)" }}>
              Nelle prossime due settimane il piano prevede {plannedAhead.toFixed(0)} km.
            </SlideUp>
          )}
        </>
      )}
    </div>
  );
}

