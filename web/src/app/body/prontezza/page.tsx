"use client";
import { MoonIcon, PulseIcon, WatchIcon, BatteryIcon } from "@/components/Icons";
import { BatteryIcon as ScreenSymbol } from "@/components/Icons";

import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { ProgressRing, Skeleton, SlideUp } from "@/components/motion/primitives";
import { ChevronRight } from "@/components/Icons";
import { READINESS_BANDS, ReadinessFactorList, SleepPhaseLegend, readinessBand } from "@/components/BodyCards";
import { useMountOnce } from "@/lib/motion";
import { useBodyToday } from "@/lib/queries";
import { formatMinutes } from "@/lib/format";
import { useScreenReady } from "@/lib/useScreenReady";

/** Screen "Prontezza": what the number on the Corpo card actually is.
 *
 * It exists because the card showed a 64 inside a ring with `MOD_RT_LOW_SS_GOOD`
 * printed underneath it -- a score with no scale, no inputs and an untranslated Garmin
 * lookup key for an explanation. Everything here is the answer to one question a user
 * should never have had to ask: sessantaquattro *di cosa*.
 *
 * Nothing on this screen is computed here. The bands are Garmin's own quartiles, the
 * factors are the per-input contributions Garmin returns with the score, and the
 * sentence is the decoded feedback key (see `garmin_labels.py`).
 */
export default function ReadinessPage() {
  const animate = useMountOnce("body-prontezza");
  const { data, isPending } = useBodyToday();
  useScreenReady(!isPending);

  const score = data?.readiness_score ?? null;
  const band = score != null ? readinessBand(score) : null;

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/body" />
          <h1 style={{ font: "600 20px/1.1 var(--font-sans)", letterSpacing: "-.02em", margin: 0 }}>
            <ScreenSymbol className="heading-symbol" aria-hidden="true" />
            Prontezza
          </h1>
        </div>
      </div>

      {isPending ? (
        <div className="stack" style={{ marginTop: 10 }}>
          <Skeleton height={150} radius={20} />
          <Skeleton height={220} radius={20} />
        </div>
      ) : score == null ? (
        <SlideUp active={animate} delayMs={80} className="card" style={{ background: "var(--surface-sunk)" }}>
          <p className="card-title">Nessun punteggio per stamattina</p>
          <p className="card-text font-serif-italic">
            La prontezza la calcola l&apos;orologio durante la notte. Senza una sincronizzazione
            recente non c&apos;è niente da spiegare.
          </p>
        </SlideUp>
      ) : (
        <>
          <SlideUp
            active={animate}
            delayMs={80}
            className="card"
            style={{
              background: "var(--verde)",
              color: "var(--verde-testo)",
              display: "flex",
              alignItems: "center",
              gap: 18,
            }}
          >
            <ProgressRing value={score / 100} size={96} strokeWidth={10} trackColor="rgba(31,51,16,.15)" color="var(--verde-testo)">
              <p className="font-mono" style={{ fontSize: 25, fontWeight: 500, margin: 0 }}>{score}</p>
            </ProgressRing>
            <div style={{ minWidth: 0 }}>
              <p className="font-mono" style={{ fontSize: 12, color: "var(--verde-testo)", margin: 0 }}>
                su 100
              </p>
              <p style={{ font: "600 22px/1.15 var(--font-sans)", letterSpacing: "-.02em", margin: "6px 0 0" }}>
                Prontezza {band?.label}
              </p>
              <p className="font-serif-italic" style={{ fontSize: 15, lineHeight: 1.35, margin: "8px 0 0", color: "var(--verde-testo)" }}>
                {band?.meaning}
              </p>
            </div>
          </SlideUp>

          <Section icon={<BatteryIcon aria-hidden="true" />} title="Che cos'è">
            <div className="card">
              <p className="font-serif-italic" style={{ fontSize: 15, lineHeight: 1.45, color: "var(--ink-2)", margin: 0 }}>
                Un voto da 0 a 100 che l&apos;orologio calcola ogni mattina mettendo insieme quanto
                e come hai dormito, la variabilità del battito durante la notte, quanto recupero
                ti resta dagli allenamenti recenti e lo stress degli ultimi giorni. Non è una
                misura della tua forma: dice solo quanto il corpo è disposto a lavorare oggi.
              </p>
            </div>
          </Section>

          <Section icon={<PulseIcon aria-hidden="true" />} title="Le fasce">
            <ul className="list">
              {READINESS_BANDS.map((entry, i) => {
                const from = i === 0 ? 0 : READINESS_BANDS[i - 1].upper;
                const to = Math.min(entry.upper - 1, 100);
                const current = entry.label === band?.label;
                return (
                  <li
                    key={entry.label}
                    className="row"
                    style={{
                      alignItems: "baseline",
                      background: current ? "var(--verde)" : undefined,
                      color: current ? "var(--verde-testo)" : undefined,
                    }}
                  >
                    <span className="font-mono" style={{ fontSize: 12.5, width: 52, flex: "none" }}>
                      {from}–{to}
                    </span>
                    <span style={{ fontSize: 14, fontWeight: current ? 700 : 600, flex: "none", width: 88 }}>
                      {entry.label}
                    </span>
                    <span style={{ fontSize: 12.5, color: current ? "var(--verde-testo)" : "var(--ink-2)", lineHeight: 1.35 }}>
                      {entry.meaning}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Section>

          {data?.readiness_factors && data.readiness_factors.length > 0 && (
            <Section icon={<PulseIcon aria-hidden="true" />} title="Da cosa nasce il tuo">
              <div className="card">
                <ReadinessFactorList factors={data.readiness_factors} />
                <p className="field-hint" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: "10px 0 0", lineHeight: 1.45 }}>
                  Sono i pesi che l&apos;orologio dichiara per ciascun ingrediente: più la barra è
                  piena, più quell&apos;ingrediente ti sta aiutando oggi.
                </p>
              </div>
            </Section>
          )}

          {data?.readiness_message && (
            <Section icon={<WatchIcon aria-hidden="true" />} title="Come lo riassume l'orologio">
              <div className="card">
                <p className="font-serif-italic" style={{ fontSize: 15, lineHeight: 1.4, color: "var(--ink-2)", margin: 0 }}>
                  {data.readiness_message}
                </p>
              </div>
            </Section>
          )}

          {data?.sleep && (
            <Section icon={<MoonIcon aria-hidden="true" />} title="La notte dietro al punteggio">
              <div className="card">
                <p style={{ fontSize: 13.5, color: "var(--ink-2)", margin: "0 0 12px", lineHeight: 1.4 }}>
                  {formatMinutes(data.sleep.total_minutes ?? 0)} in tutto
                  {data.sleep.score != null && `, qualità ${data.sleep.score} su 100`}.
                </p>
                <SleepPhaseLegend sleep={data.sleep} />
              </div>
            </Section>
          )}

          <SlideUp active={animate} delayMs={340}>
            <ul className="list">
              <li>
                <Link data-track="body.prontezza.body-stato" href="/body/stato" className="row">
                  <span className="row-main">
                    <span className="row-title">E l&apos;allenamento di oggi?</span>
                    <span className="row-meta font-serif-italic">
                      Questo è il punteggio dell&apos;orologio. Il giudizio su cosa farne è in Stato del
                      giorno, e usa anche il carico e la seduta in programma.
                    </span>
                  </span>
                  <span className="row-end"><ChevronRight size={18} /></span>
                </Link>
              </li>
            </ul>
          </SlideUp>

          <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: "12px 0 0", lineHeight: 1.45 }}>
            Il punteggio lo calcola Garmin, non quest&apos;app: qui è solo spiegato. Orientamento
            sportivo generale, non un consiglio clinico.
          </p>
        </>
      )}
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className="section-icon" aria-hidden="true">{icon}</span>
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}
