"use client";
import { CheckIcon as ScreenSymbol } from "@/components/Icons";

import { useMemo } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton, SlideUp } from "@/components/motion/primitives";
import { ChevronRight } from "@/components/Icons";
import { DistributionBar, FindingCard, SessionExecutionRow } from "@/components/ExecutionBlocks";
import { useMountOnce } from "@/lib/motion";
import { useExecutionBlock, usePlanQuery } from "@/lib/queries";
import { shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import { formatShortDate } from "@/lib/format";
import { useScreenReady } from "@/lib/useScreenReady";

/** Screen "Come ti alleni davvero": the plan's intention against the stream's verdict.
 *
 * This is the screen that can catch a mistake the athlete is certain they are not
 * making. Running the easy days too hard is the most common error in endurance training,
 * and the people who make it are sure they do not -- because every individual run feels
 * reasonable at the time. Only the distribution settles it, and only a second-by-second
 * stream can produce the distribution.
 *
 * Every claim carries a badge saying what kind of claim it is: a measurement, a finding
 * from the research, or a correlation in this athlete's own uncontrolled data. Three very
 * different levels of confidence, and reading them in the same voice is how an app ends
 * up sounding certain about things nobody is certain about.
 */

// Eight weeks: long enough for a distribution to mean something, short enough to still
// describe the block being trained rather than the athlete's whole history.
const BLOCK_WEEKS = 8;

export default function ExecutionPage() {
  const animate = useMountOnce("coach-esecuzione");
  const { data: plan, isHydrated } = usePlanQuery();

  // `shiftDateKey` rather than arithmetic on `Date.now()`: the latter is a call the
  // render-purity rule rejects inside a memo, and the helper is what the rest of the app
  // already uses to walk the calendar.
  const today = toDateKey(new Date());
  const sessions = useMemo(() => {
    const from = shiftDateKey(today, -BLOCK_WEEKS * 7);
    return (plan?.sessions ?? []).filter((s) => s.date >= from && s.date <= today);
  }, [plan, today]);

  const query = useExecutionBlock(sessions, isHydrated);
  useScreenReady(isHydrated && !query.isPending);
  const data = query.data;

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/coach" />
          <h1 style={{ font: "600 20px/1.1 var(--font-sans)", letterSpacing: "-.02em", margin: 0 }}>
            <ScreenSymbol className="heading-symbol" aria-hidden="true" />
            Aderenza al piano
          </h1>
        </div>
      </div>

      {!isHydrated || query.isPending ? (
        <div className="stack">
          <Skeleton height={140} radius={20} />
          <Skeleton height={180} radius={20} />
        </div>
      ) : sessions.length === 0 ? (
        <Empty
          title="Nessuna seduta nelle ultime otto settimane"
          body="Questa schermata confronta quello che il piano chiedeva con quello che hai fatto davvero. Senza un piano importato non c'è il primo dei due termini."
          href="/import"
          cta="Importa un piano"
        />
      ) : !data?.zones ? (
        <Empty
          title="Mi mancano le tue zone"
          body="Mi serve la tua frequenza di soglia. Garmin non ce l'ha, e non riesco ancora a stimarla io: basta una corsa sostenuta di almeno 20 minuti, con il battito affidabile (meglio con la fascia). Appena ci sono, le zone compaiono da sole. Niente 220 meno l'età: sbaglia più delle zone che dovrebbe definire."
          href="/activities"
          cta="Vedi le tue corse"
        />
      ) : !data.block ? (
        <Empty
          title="Nessuna seduta con la fascia cardiaca"
          body="Le sedute ci sono, ma nessuna ha uno stream di frequenza da leggere. Serve un orologio o una fascia che la registri, e l'attività va sincronizzata su Strava."
          href="/settings"
          cta="Controlla la connessione a Strava"
        />
      ) : (
        <>
          <SlideUp
            active={animate}
            delayMs={80}
            className="card"
            style={{ background: "var(--inchiostro)", color: "var(--crema)" }}
          >
            <p className="font-mono" style={{ fontSize: 12, color: "var(--inchiostro-su-scuro)", margin: 0 }}>
              {formatShortDate(data.block.from_date)} – {formatShortDate(data.block.to_date)} · {data.block.sessions} sedute
            </p>
            <p style={{ font: "600 34px/1 var(--font-sans)", letterSpacing: "-.03em", margin: "12px 0 0" }}>
              {Math.round(data.block.easy_share * 100)}%
            </p>
            <p style={{ fontSize: 13.5, color: "var(--inchiostro-su-scuro)", margin: "4px 0 0" }}>
              del tempo sotto la soglia aerobica
            </p>
            <p style={{ fontSize: 15, lineHeight: 1.35, margin: "14px 0 0", color: "var(--crema)" }}>
              Il riferimento dell&apos;allenamento polarizzato è circa l&apos;80%. È la base aerobica a
              crescere lì, non nella fascia intermedia.
            </p>
          </SlideUp>

          <DistributionBar block={data.block} animate={animate} />

          <section className="section">
            <div className="section-head">
              <h2 className="section-title">Cosa dicono i dati</h2>
            </div>
            <div className="stack">
              {data.block.findings.map((finding, i) => (
                <FindingCard key={finding.key} finding={finding} animate={animate} delayMs={200 + i * 60} />
              ))}
            </div>
          </section>

          <SlideUp active={animate} delayMs={380} className="card" style={{ background: "var(--surface-sunk)" }}>
            <p className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0 }}>
              le tue zone
            </p>
            <p className="font-mono" style={{ fontSize: 14, margin: "8px 0 0" }}>{data.zones.describe}</p>
            <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: "8px 0 0", lineHeight: 1.4 }}>
              {data.zones.source === "stimato"
                ? <>Garmin non ha una soglia sul tuo account: questa ({data.zones.threshold_hr} bpm) è stimata dalle tue corse più impegnative, escluse quelle con il battito inaffidabile. Una gara o un test la rendono più precisa.</>
                : <>Ricavate dalla soglia del lattato che Garmin stima dalle tue sedute ({data.zones.threshold_hr} bpm), non da una formula sull&apos;età.</>}
            </p>
          </SlideUp>

          {data.sessions.length > 0 && (
            <section className="section">
              <div className="section-head">
                <h2 className="section-title">Seduta per seduta</h2>
              </div>
              <div className="stack">
                {data.sessions.map((execution, i) => (
                  <SessionExecutionRow
                    key={execution.activity_id}
                    execution={execution}
                    animate={animate}
                    delayMs={420 + i * 40}
                  />
                ))}
              </div>
            </section>
          )}

          <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: "6px 0 0", lineHeight: 1.45 }}>
            La frequenza cardiaca insegue lo sforzo con un minuto o due di ritardo, e sale con
            il caldo, le salite e la disidratazione a parità di fatica. Una singola seduta fuori
            posto non vuol dire niente: conta la distribuzione. Orientamento sportivo generale,
            non un consiglio clinico.
          </p>
        </>
      )}
    </div>
  );
}

function Empty({ title, body, href, cta }: { title: string; body: string; href: string; cta: string }) {
  return (
    <div className="stack">
      <div className="card" style={{ background: "var(--surface-sunk)" }}>
        <p className="card-title">{title}</p>
        <p className="card-text font-serif-italic">{body}</p>
      </div>
      <ul className="list">
        <li>
          <Link data-track="coach.esecuzione.href" href={href} className="row">
            <span className="row-main"><span className="row-title">{cta}</span></span>
            <span className="row-end"><ChevronRight size={16} /></span>
          </Link>
        </li>
      </ul>
    </div>
  );
}
