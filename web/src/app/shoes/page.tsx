"use client";
import { DistanceIcon } from "@/components/Icons";
import { ShoeIcon as ScreenSymbol } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { BarGrow, SlideUp, WordIn } from "@/components/motion/primitives";
import { useMountOnce } from "@/lib/motion";
import { useRetireShoe, useShoes, useUnretireShoe } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

export default function ShoesPage() {
  return (
    <Suspense fallback={null}>
      <ShoesScreen />
    </Suspense>
  );
}

function ShoesScreen() {
  const animate = useMountOnce("shoes");
  const searchParams = useSearchParams();
  const from = searchParams.get("from") ?? "/settings";
  const shoesQuery = useShoes();
  useScreenReady(!shoesQuery.isLoading);
  const retire = useRetireShoe();
  const unretire = useUnretireShoe();

  const shoes = shoesQuery.data?.shoes ?? [];
  const active = shoes.filter((s) => !s.retired);
  const retired = shoes.filter((s) => s.retired);

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref={from} />
          <span className="detail-caption">da Strava</span>
        </div>
      </div>

      <WordIn active={animate} as="h1" className="page-title" style={{ fontSize: 30, marginTop: 6 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />
        Usura scarpe
      </WordIn>

      <p className="page-sub font-serif-italic" style={{ maxWidth: "46ch", margin: 0 }}>
        Ogni km svolto va sulla scarpa che hai segnato su Strava. Sopra i 600-700 km l&apos;ammortizzazione cede prima che te ne accorga.
      </p>

      {shoesQuery.isLoading && (
        <p className="font-serif-italic" style={{ fontSize: 14, color: "var(--ink-2)", marginTop: 12 }}>Carico le scarpe da Strava...</p>
      )}

      {!shoesQuery.isLoading && shoes.length === 0 && (
        <div className="card">
          <p className="card-text" style={{ margin: 0 }}>
            Nessuna scarpa trovata su Strava. Aggiungine una nel tuo profilo Strava per vederla qui.
          </p>
        </div>
      )}

      <div className="stack" style={{ marginTop: 8 }}>
        {active.map((shoe, i) => (
          <ShoeCard key={shoe.id} shoe={shoe} highlight={shoe.wear_percent >= 100} delay={i * 100} active={animate} onRetire={() => retire.mutate(shoe.id)} retiring={retire.isPending && retire.variables === shoe.id} />
        ))}
      </div>

      {retired.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">Archiviate</h2>
          </div>
          <ul className="list">
            {retired.map((shoe) => (
              <li key={shoe.id} className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                <span className="row-main">
                  <span className="row-title" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span>{shoe.name}</span>
                    <span className="badge">Ritirata</span>
                  </span>
                  <span className="row-meta font-mono">{shoe.distance_km.toFixed(0)} km</span>
                </span>
                <button data-track="shoes.onunretire"
                  type="button"
                  onClick={() => unretire.mutate(shoe.id)}
                  {...dis(unretire.isPending && unretire.variables === shoe.id, "in_caricamento")}
                  className="btn"
                  data-size="sm"
                >
                  Ripristina
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ShoeCard({
  shoe,
  highlight,
  delay,
  active,
  onRetire,
  retiring,
}: {
  shoe: { id: string; name: string; distance_km: number; wear_percent: number; weeks_remaining: number | null };
  highlight: boolean;
  delay: number;
  active: boolean;
  onRetire: () => void;
  retiring: boolean;
}) {
  return (
    <SlideUp active={active} delayMs={delay}>
      <div
        className="card"
        style={{
          background: highlight ? "var(--danger-soft)" : undefined,
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
          <span className="card-title" style={{ color: highlight ? "var(--rosso-testo)" : undefined }}>{shoe.name}</span>
          <span className="font-mono" style={{ fontSize: 13, color: highlight ? "var(--rosso-avviso)" : "var(--ink-2)" }}>
            {shoe.distance_km.toFixed(0)} km
          </span>
        </div>
        <div style={{ marginTop: 10 }}>
          <BarGrow value={shoe.wear_percent / 100} color={highlight ? "var(--rosso-avviso)" : "var(--accent)"} trackColor={highlight ? "var(--corallo-chiaro)" : "var(--surface-sunk)"} active={active} delayMs={delay} />
        </div>
        <p className="card-meta" style={{ fontSize: 12, color: highlight ? "var(--rosso-testo)" : "var(--ink-2)", margin: "8px 0 0" }}>
          <DistanceIcon className="action-symbol" aria-hidden="true" />{shoe.wear_percent.toFixed(0)}% dei 700 km
          {shoe.weeks_remaining != null && ` · a questo ritmo si esauriscono in ${shoe.weeks_remaining} settiman${shoe.weeks_remaining === 1 ? "a" : "e"}`}
        </p>
        <button data-track="shoes.onretire"
          type="button"
          onClick={onRetire}
          {...dis(retiring, "in_caricamento")}
          className="btn"
          data-size="sm"
          data-block
          style={{ marginTop: 12 }}
        >
          Segna {shoe.name} come ritirata
        </button>
      </div>
    </SlideUp>
  );
}
