"use client";

import { useState } from "react";
import { Button, Card, EmptyState, LineArt, Row, ScreenHeader } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { describeError } from "@/lib/errorText";
import { formatDistance, formatDistanceNumber } from "@/lib/format";
import { useDisplayUnits, withConnectionReturn, type DisplayUnits } from "@/lib/settings";
import { dis } from "@/lib/disabled";
import { safeReturnHref } from "@/lib/navigation";
import { useRetireShoe, useShoes, useStravaStatus, useUnretireShoe } from "@/lib/queries";
import type { Shoe } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { LoadError, LoadingCards } from "./parts";
import s from "./profile.module.css";

/** Scarpe (mock-up `scarpe`): shoes from Strava with their km and how worn they are.
 * The wear limit per shoe is derived from the server's `wear_percent` (default 700 km). */
export function ScarpeView({ from }: { from?: string | null }) {
  const units = useDisplayUnits();
  const strava = useStravaStatus();
  const connected = strava.data?.connected ?? false;
  const shoes = useShoes(connected);
  const needsReconnect = strava.data?.needs_reconnect || (shoes.error instanceof ApiError && shoes.error.category === "strava_not_connected");
  const connectHref = withConnectionReturn("/connect-strava", "/shoes");
  useScreenReady(!strava.isPending && (!connected || !shoes.isPending));
  const retire = useRetireShoe();
  const unretire = useUnretireShoe();
  const [showArchived, setShowArchived] = useState(false);

  const back = safeReturnHref(from ?? null, "/profile");
  const all = shoes.data?.shoes ?? [];
  const active = all.filter((x) => !x.retired);
  const archived = all.filter((x) => x.retired);

  let body;
  if (strava.isPending || (connected && shoes.isPending)) {
    body = <LoadingCards count={3} height={90} />;
  } else if (strava.isError) {
    body = <LoadError title="Non riesco a leggere Strava" body={describeError(strava.error, "Riprova tra poco.").message} onRetry={() => strava.refetch()} track="shoes" />;
  } else if (needsReconnect) {
    body = <EmptyState art="scarpe" title="Strava da ricollegare"
      body="Rinnova il collegamento per aggiornare la distanza delle scarpe."
      action={<Button href={connectHref} data-track="shoes.connect-strava">Ricollega Strava</Button>} />;
  } else if (!connected) {
    body = (
      <EmptyState
        art="scarpe"
        title="Le scarpe arrivano da Strava"
        body="Collega Strava: calcolo la distanza di ogni scarpa e ti dico quando cambiarla."
        action={
          <Button href={connectHref} data-track="shoes.connect-strava">
            Collega Strava
          </Button>
        }
      />
    );
  } else if (shoes.isError) {
    body = <LoadError title="Non riesco a leggere le scarpe" body={describeError(shoes.error, "Riprova tra poco.").message} onRetry={() => shoes.refetch()} track="shoes" />;
  } else if (all.length === 0) {
    body = <EmptyState art="scarpe" title="Nessuna scarpa su Strava" body="Aggiungi una scarpa nel tuo profilo Strava e segnala nelle corse: compare qui." />;
  } else {
    body = (
      <>
        <div className={s.art}>
          <LineArt name="scarpe" size={170} />
        </div>
        {active.map((shoe) => (
          <ShoeCard key={shoe.id} shoe={shoe} units={units} onRetire={() => retire.mutate(shoe.id)} busy={retire.isPending && retire.variables === shoe.id} />
        ))}
        {active.length === 0 && <p className={s.foot}>Nessuna scarpa attiva: sono tutte archiviate.</p>}
        {archived.length > 0 && (
          <div className={s.archive}>
            <button type="button" className={s.lnk} aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)} data-track="shoes.archived">
              Archiviate ({archived.length})
            </button>
          </div>
        )}
        {showArchived && archived.length > 0 && (
          <Card variant="flat">
            {archived.map((shoe) => (
              <Row
                key={shoe.id}
                label={shoe.name}
                sub={formatDistance(shoe.distance_km, units, 0)}
                trailing={
                  <button
                    type="button"
                    className={s.lnk}
                    onClick={() => unretire.mutate(shoe.id)}
                    {...dis(unretire.isPending && unretire.variables === shoe.id, "in_caricamento")}
                    data-track="shoes.unretire"
                  >
                    Ripristina
                  </button>
                }
              />
            ))}
          </Card>
        )}
        {(retire.isError || unretire.isError) && (
          <p className={`${s.alert} ${s.alertPad}`} role="alert">
            Non sono riuscito a salvare. Riprova.
          </p>
        )}
      </>
    );
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Scarpe" back={back} />
      {body}
    </div>
  );
}

function ShoeCard({ shoe, units, onRetire, busy }: { shoe: Shoe; units: DisplayUnits; onRetire: () => void; busy: boolean }) {
  const pct = Math.max(0, Math.round(shoe.wear_percent));
  const limit = shoe.wear_percent > 0 ? Math.round(shoe.distance_km / (shoe.wear_percent / 100) / 50) * 50 : 700;
  const worn = pct >= 90;
  return (
    <Card>
      <div className={s.shoeHead}>
        <div style={{ minWidth: 0 }}>
          <h2 className={s.shoeName}>{shoe.name}</h2>
          <p className={s.shoeKm}>
            {formatDistanceNumber(shoe.distance_km, units, 0)} di {formatDistance(limit, units, 0)}
          </p>
        </div>
        <span className={s.shoePct} data-worn={worn || undefined}>
          {pct}%
        </span>
      </div>
      <div className={s.pbar} role="progressbar" aria-label={`Usura ${shoe.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)}>
        <i style={{ transform: `scaleX(${Math.min(1, pct / 100)})` }} />
      </div>
      <div className={s.shoeFoot}>
        <span>
          {shoe.weeks_remaining != null
            ? pct >= 100
              ? "Da cambiare"
              : `Ancora circa ${shoe.weeks_remaining} ${shoe.weeks_remaining === 1 ? "settimana" : "settimane"}`
            : worn
              ? "Quasi da cambiare"
              : ""}
        </span>
        <button type="button" className={s.lnk} onClick={onRetire} {...dis(busy, "in_caricamento")} data-track="shoes.retire">
          Archivia
        </button>
      </div>
    </Card>
  );
}
