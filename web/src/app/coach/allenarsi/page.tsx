"use client";
import { RunnerIcon as ScreenSymbol } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton, SlideUp } from "@/components/motion/primitives";
import { ChevronRight } from "@/components/Icons";
import { DistributionBar, FindingCard } from "@/components/ExecutionBlocks";
import { PaceProfileCard, PrescriptionCard, SensitivityTable } from "@/components/PrescriptionCard";
import { ZoneRecalibrationCard } from "@/components/ZoneRecalibrationCard";
import { useMountOnce } from "@/lib/motion";
import { useCoachPlan, useZoneRecalibration } from "@/lib/queries";
import { formatShortDate } from "@/lib/format";
import { useScreenReady } from "@/lib/useScreenReady";

/** Screen "Come ti alleni": the diagnosis, and the sessions that change it.
 *
 * The one screen in this app that goes all the way from a measurement to a workout in
 * the plan. Everything else stops at a finding, and a finding the athlete has to
 * translate into a session themselves is a finding most people will not act on.
 *
 * It reads the stored history only -- no imported plan required. That is deliberate and
 * it is what makes it work at all for an account training off the Garmin calendar: the
 * question here is what was *done*, and a plan file only ever says what was intended.
 */
export default function CoachTrainingPage() {
  const animate = useMountOnce("coach-allenarsi");
  const { data, isPending, isError, refetch, isFetching } = useCoachPlan();
  useScreenReady(!isPending);
  const { data: recalibration } = useZoneRecalibration(70);

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/coach" />
          <h1 style={{ font: "600 20px/1.1 var(--font-sans)", letterSpacing: "-.02em", margin: 0 }}>
            <ScreenSymbol className="heading-symbol" aria-hidden="true" />
            Distribuzione e prescrizioni
          </h1>
        </div>
      </div>

      {isPending ? (
        <div className="stack">
          <Skeleton height={150} radius={20} />
          <Skeleton height={200} radius={20} />
        </div>
      ) : isError && !data ? (
        <Failed onRetry={() => refetch()} retrying={isFetching} />
      ) : !data?.zones ? (
        recalibration?.estimated_lthr ? (
          <ZoneRecalibrationCard data={recalibration} animate={animate} delayMs={80} />
        ) : (
          <Empty
            title="Mi mancano le tue zone"
            body="Mi serve la tua frequenza di soglia. Garmin non ce l'ha, e non riesco ancora a stimarla io: basta una corsa sostenuta di almeno 20 minuti, con il battito affidabile (meglio con la fascia). Appena ci sono, le zone compaiono da sole. Niente 220 meno l'età: sbaglia più delle zone che dovrebbe definire."
            href="/activities"
            cta="Vedi le tue corse"
          />
        )
      ) : !data.block ? (
        <Empty
          title="Non ho ancora abbastanza corse"
          body="Servono sedute di corsa con la frequenza cardiaca registrata, sincronizzate su Strava. Le altre attività non entrano: le zone sono tarate su una soglia di corsa, e misurare una sciata con quel righello non vuol dire niente."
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
              {formatShortDate(data.block.from_date)} – {formatShortDate(data.block.to_date)} ·{" "}
              {data.block.sessions} corse
            </p>
            <p style={{ font: "600 34px/1 var(--font-sans)", letterSpacing: "-.03em", margin: "12px 0 0" }}>
              {Math.round(data.block.easy_share * 100)}%
            </p>
            <p style={{ fontSize: 13.5, color: "var(--inchiostro-su-scuro)", margin: "4px 0 0" }}>
              del tempo di corsa sotto la soglia aerobica
            </p>
            <p style={{ fontSize: 15, lineHeight: 1.35, margin: "14px 0 0", color: "var(--crema)" }}>
              Il riferimento dell&apos;allenamento polarizzato è circa l&apos;80%. È la base aerobica a
              crescere lì, non nella fascia intermedia.
            </p>
          </SlideUp>

          <DistributionBar block={data.block} animate={animate} />

          {recalibration && (
            <ZoneRecalibrationCard data={recalibration} animate={animate} delayMs={140} />
          )}

          <section className="section">
            <div className="section-head">
              <h2 className="section-title">Cosa dicono i dati</h2>
            </div>
            <div className="stack">
              {data.block.findings.map((finding, i) => (
                <FindingCard key={finding.key} finding={finding} animate={animate} delayMs={160 + i * 60} />
              ))}
            </div>
          </section>

          {data.prescriptions.length > 0 && (
            <section className="section">
              <div className="section-head">
                <h2 className="section-title">Cosa fare, in ordine</h2>
              </div>
              <p className="page-sub" style={{ fontSize: 13, margin: "0 0 12px", lineHeight: 1.45 }}>
                Una cosa per volta. Se vivi nella fascia intermedia, rallentare viene prima di
                aggiungere qualità: farlo al contrario è come ci si è finiti.
              </p>
              {data.prescriptions.map((prescription, i) => (
                <PrescriptionCard
                  key={prescription.key}
                  prescription={prescription}
                  animate={animate}
                  delayMs={260 + i * 80}
                />
              ))}
            </section>
          )}

          {data.profile && (
            <PaceProfileCard easy={data.profile.easy} threshold={data.profile.threshold} animate={animate} delayMs={440} />
          )}

          <SensitivityTable rows={data.sensitivity} animate={animate} delayMs={480} />

          <SlideUp active={animate} delayMs={520} className="card" style={{ background: "var(--surface-sunk)" }}>
            <p className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0 }}>
              le tue zone
            </p>
            <p className="font-mono" style={{ fontSize: 14, margin: "8px 0 0" }}>{data.zones.describe}</p>
          </SlideUp>

          <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: "6px 0 0", lineHeight: 1.45 }}>
            Le sedute proposte sono scritte sui tuoi passi misurati, non su una tabella. Restano
            una proposta: nessuna finisce nel piano finché non la aggiungi tu. Orientamento
            sportivo generale, non un consiglio clinico.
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
          <Link data-track="coach.allenarsi.href" href={href} className="row">
            <span className="row-main"><span className="row-title">{cta}</span></span>
            <span className="row-end"><ChevronRight size={16} /></span>
          </Link>
        </li>
      </ul>
    </div>
  );
}

/** A failed request is not an empty history: saying "mi mancano le tue zone" here would
 * send the athlete off to fix a Garmin connection that is fine. */
function Failed({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <div className="stack" role="alert">
      <div className="card" style={{ background: "var(--surface-sunk)" }}>
        <p className="card-title">Non sono riuscito a leggere il tuo storico</p>
        <p className="card-text font-serif-italic">
          È un problema di connessione, non dei tuoi dati. Riprova fra un momento.
        </p>
      </div>
      <button data-track="coach.allenarsi.onretry"
        type="button"
        onClick={onRetry}
        {...dis(retrying, "in_caricamento")}
        className="btn"
        data-block
      >
        {retrying ? "Riprovo…" : "Riprova"}
      </button>
    </div>
  );
}
