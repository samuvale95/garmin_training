"use client";

import { Card, EmptyState, ScreenHeader } from "@/components/v2";
import { useZoneRecalibration } from "@/lib/queries";
import type { ZoneBoundary, ZoneRecalibrationData } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel, LoadError, LoadingCards } from "./parts";
import s from "./profile.module.css";

const ZONE_CLASS = [s.z1, s.z2, s.z3, s.z4, s.z5];

/** Zone (mock-up `zone`): heart-rate and pace zones, computed from the runs
 * (`/coach/zones/recalibrate`, LTHR and threshold pace from the last 10 weeks). */
export function ZoneView() {
  const zones = useZoneRecalibration();
  useScreenReady(!zones.isPending);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Zone" back="/profile" />
      {zones.isPending ? (
        <LoadingCards count={3} height={150} />
      ) : zones.isError ? (
        <LoadError title="Non riesco a calcolare le zone" onRetry={() => zones.refetch()} track="zones" />
      ) : zones.data.status === "dati_insufficienti" || zones.data.zones.length === 0 ? (
        <>
          <HowCard data={zones.data} />
          <EmptyState art="vuoto" title="Servono più corse" body="Calcolo le zone da corse con il battito. Dopo qualche corsa all'orologio compaiono qui." />
        </>
      ) : (
        <>
          <HowCard data={zones.data} />
          <ZoneList title="Battito, bpm" zones={zones.data.zones} pick={(z) => z.hr_range_formatted} />
          <ZoneList title="Ritmo, min/km" zones={zones.data.zones} pick={(z) => z.pace_range_formatted} />
        </>
      )}
    </div>
  );
}

function HowCard({ data }: { data: ZoneRecalibrationData }) {
  const lthr = data.estimated_lthr ?? data.current_lthr;
  const pace = data.estimated_threshold_pace_formatted ?? data.current_threshold_pace_formatted;
  const changed = data.status === "ricalibrazione_consigliata" || data.status === "migliorato";
  return (
    <Card>
      <CardLabel>Come le calcolo</CardLabel>
      <p style={{ margin: 0, fontWeight: 600 }}>{data.headline}</p>
      <p className={s.note}>
        Le calcolo dalle tue corse con il battito, a partire dalla soglia
        {lthr ? `: ${lthr} bpm` : ""}
        {pace ? `, ${pace}` : ""}.
        {changed && data.current_threshold_pace_formatted && data.estimated_threshold_pace_formatted
          ? ` Soglia da ${data.current_threshold_pace_formatted} a ${data.estimated_threshold_pace_formatted}.`
          : ""}
      </p>
    </Card>
  );
}

/** "5:40/km – 6:10/km" -> "5:40–6:10"; "135–150 bpm" -> "135–150" (the unit is in the title). */
function compact(range: string): string {
  return range.replace(/\/km/g, "").replace(/\s*bpm/g, "").replace(/\s*[–-]\s*/g, "–").trim();
}

function ZoneList({ title, zones, pick }: { title: string; zones: ZoneBoundary[]; pick: (z: ZoneBoundary) => string }) {
  return (
    <Card>
      <CardLabel>{title}</CardLabel>
      <ul className={s.zones}>
        {zones.map((z, i) => (
          <li key={z.zone_number} className={s.zone}>
            <i className={ZONE_CLASS[Math.min(i, ZONE_CLASS.length - 1)]} aria-hidden="true" />
            <b>{z.name.replace(/\s*·\s*/, " ")}</b>
            <span>{compact(pick(z))}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
