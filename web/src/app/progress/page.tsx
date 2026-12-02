"use client";
import { TargetIcon } from "@/components/Icons";
import { TrendUpIcon as ScreenSymbol } from "@/components/Icons";

import { PageHeader } from "@/components/PageHeader";
import { Skeleton, SlideUp, WordIn } from "@/components/motion/primitives";
import { Mascot, Tokens } from "@/components/ProgressBits";
import { formatFullDate } from "@/lib/format";
import { useMountOnce } from "@/lib/motion";
import { useProgress } from "@/lib/queries";
import type { Badge } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

/** "Progressi": the streak, this week's Disciplina points with every reason, the badges.
 * Nothing here rewards volume (see `training_plan/progress.py`): points come from
 * showing up, respecting rest and listening to the body. */
export default function ProgressPage() {
  const animate = useMountOnce("progress");
  const { data, isPending, isError } = useProgress();
  useScreenReady(!isPending);

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/today" />
          <span className="detail-caption">progressi</span>
        </div>
      </div>

      <WordIn active={animate} as="h1" className="page-title" style={{ fontSize: 30 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />
        I tuoi progressi
      </WordIn>

      {isPending ? (
        <Skeleton height={200} radius={20} />
      ) : isError || !data ? (
        <div className="notice" data-tone="danger" role="alert">
          <p>Non sono riuscito a calcolare i progressi. Riprova fra un momento.</p>
        </div>
      ) : (
        <>
          <SlideUp active={animate} delayMs={80} className="card" style={{ background: "var(--inchiostro)", color: "var(--crema)", display: "flex", gap: 14, alignItems: "center" }}>
            <div style={{ flex: 1 }}>
              <p className="font-mono" style={{ fontSize: 12, color: "var(--inchiostro-su-scuro)", margin: 0 }}>
                serie
              </p>
              <p style={{ font: "600 40px/1 var(--font-sans)", letterSpacing: "-.03em", margin: "8px 0 0" }}>
                {data.streak}
                <span style={{ fontSize: 15, fontWeight: 500 }}> {data.streak === 1 ? "settimana" : "settimane"} di fila</span>
              </p>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
                <Tokens tokens={data.tokens} max={data.max_tokens} />
                <span style={{ fontSize: 12, color: "var(--inchiostro-su-scuro)" }}>salva-serie</span>
              </div>
              <p className="font-serif-italic" style={{ fontSize: 14, lineHeight: 1.35, margin: "12px 0 0", color: "var(--crema)" }}>
                {data.mascot.sentence}
              </p>
            </div>
            <Mascot state={data.mascot.state} size={96} />
          </SlideUp>

          <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0, lineHeight: 1.4 }}>
            Una settimana è attiva con almeno 2 allenamenti. Ogni 4 settimane di fila guadagni un salva-serie (massimo{" "}
            {data.max_tokens}); una settimana con dolore segnalato non rompe la serie.
          </p>

          <SlideUp active={animate} delayMs={160} className="card">
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
              <p style={{ font: "600 12px var(--font-sans)", color: "var(--ink-2)", margin: 0 }}>Punti Disciplina, questa settimana</p>
              <p style={{ font: "600 22px/1 var(--font-sans)", margin: 0 }}>{data.week_points}</p>
            </div>
            {data.week_lines.length === 0 ? (
              <p className="card-text" style={{ marginTop: 8 }}>
                Ancora niente: i giorni contano quando sono finiti.
              </p>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: "10px 0 0", display: "flex", flexDirection: "column", gap: 6 }}>
                {data.week_lines.map((line, i) => (
                  <li key={`${line.date}-${i}`} style={{ display: "flex", gap: 10, fontSize: 13, lineHeight: 1.35 }}>
                    <span className="font-mono" style={{ width: 34, flex: "none", textAlign: "right", color: line.points < 0 ? "var(--danger)" : "var(--ok)" }}>
                      {line.points > 0 ? `+${line.points}` : line.points}
                    </span>
                    <span>{line.reason}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="font-mono field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: "10px 0 0" }}>
              {data.total_points} punti nelle ultime 52 settimane
            </p>
          </SlideUp>

          <section className="section">
            <div className="section-head">
              <h2 className="section-title">Traguardi</h2>
            </div>
            {/* Earned ones become a row of chips -- a trophy shelf -- and the cards are kept
                for what is still ahead, with its progress. Same weight for both hid which
                was which. */}
            {data.badges.some((b) => b.earned) && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
                {data.badges.filter((b) => b.earned).map((badge) => (
                  <span
                    key={badge.key}
                    title={badge.description}
                    className="badge"
                    data-tone="accent"
                  >
                    ★ {badge.title}
                  </span>
                ))}
              </div>
            )}
            <div className="stats" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
              {data.badges.filter((b) => !b.earned).map((badge, i) => (
                <BadgeCard key={badge.key} badge={badge} animate={animate} delayMs={220 + i * 40} />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function BadgeCard({ badge, animate, delayMs }: { badge: Badge; animate: boolean; delayMs: number }) {
  return (
    <SlideUp
      active={animate}
      delayMs={delayMs}
      className="card"
      style={{
        background: badge.earned ? "var(--corallo)" : undefined,
        color: badge.earned ? "var(--corallo-testo)" : undefined,
        padding: 14,
      }}
    >
      <p className="card-title" style={{ fontSize: 14 }}><TargetIcon className="action-symbol" aria-hidden="true" />{badge.title}</p>
      <p className="card-text" style={{ fontSize: 12, lineHeight: 1.35, marginTop: 4 }}>{badge.description}</p>
      <p className="font-mono field-hint" style={{ fontSize: 12, margin: "8px 0 0", color: badge.earned ? "var(--corallo-testo)" : "var(--ink-2)" }}>
        {badge.earned ? (badge.earned_on ? formatFullDate(badge.earned_on) : "raggiunto") : `${badge.progress}/${badge.target}`}
      </p>
    </SlideUp>
  );
}
