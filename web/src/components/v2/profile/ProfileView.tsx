"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, IconButton, Row, ScreenHeader, Skeleton } from "@/components/v2";
import { formatDistance, formatDistanceNumber } from "@/lib/format";
import { connectionLabel, useDisplayUnits } from "@/lib/settings";
import { AppErrorState } from "@/components/v2/global-states";
import { useAthleteIdentity } from "@/lib/identity";
import {
  useAthleteLevel,
  useAthleteProfile,
  useCredits,
  useGarminDevice,
  useGarminStatus,
  usePlanQuery,
  useProfileStats,
  useRecords,
  useShoes,
  useStravaStatus,
} from "@/lib/queries";
import type { AthleteExperience, RecordDistance } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel } from "./parts";
import { capitalize, formatAgo, formatDay, formatNumber, formatRaceTime, initialOf } from "./format";
import s from "./profile.module.css";

const EXPERIENCE: Record<AthleteExperience, string> = {
  iniziato: "ha appena iniziato a correre",
  "1_3_anni": "corre da 1–3 anni",
  "3_piu": "corre da più di 3 anni",
};

export const RECORD_ORDER: { key: RecordDistance; short: string; long: string; distance?: number }[] = [
  { key: "5k", short: "5 km", long: "5 km", distance: 5 },
  { key: "10k", short: "10 km", long: "10 km", distance: 10 },
  { key: "half", short: "Mezza", long: "Mezza maratona" },
  { key: "marathon", short: "Maratona", long: "Maratona" },
];

/** Profilo (mock-up `profilo`): who you are at a glance — the year's numbers, personal
 * bests, then the groups of settings. Opened from the avatar; the gear opens Impostazioni. */
export function ProfileView() {
  const router = useRouter();
  const units = useDisplayUnits();
  const identity = useAthleteIdentity();
  const stats = useProfileStats();
  const records = useRecords();
  const level = useAthleteLevel();
  const athlete = useAthleteProfile();
  const credits = useCredits();
  const garmin = useGarminStatus();
  const device = useGarminDevice(garmin.data?.connected ?? false);
  const strava = useStravaStatus();
  const shoes = useShoes(strava.data?.connected ?? false);
  const { data: plan } = usePlanQuery();
  useScreenReady(!stats.isPending && !records.isPending);

  const name = identity.name ?? "Tu";
  const experience = athlete.data?.athlete?.experience;
  const tagline = [level.data?.level_name, experience ? EXPERIENCE[experience] : null].filter(Boolean).join(", ");

  const activeShoes = strava.data?.connected ? shoes.data?.shoes.filter((x) => !x.retired).length : undefined;
  const goal = plan?.goal ?? null;

  const c = credits.data;
  const creditsSub = c
    ? c.unlimited
      ? "Senza limiti (admin)"
      : `${plural(Math.max(0, c.edits.limit - c.edits.used), "ritocco", "ritocchi")}, ${plural(Math.max(0, c.plan.limit - c.plan.used), "piano", "piani")}`
    : "Piano su misura e ritocchi";

  const garminConnected = garmin.data?.connected;
  const syncSub = garminConnected
    ? device.data?.last_synced_at
      ? `Ultima lettura ${formatAgo(device.data.last_synced_at)}`
      : "Sedute e corse con l'orologio"
    : garmin.isError ? "Stato non disponibile" : garmin.data ? connectionLabel(garmin.data) : undefined;

  return (
    <div className={s.screen}>
      <ScreenHeader
        title="Profilo"
        back="/today"
        action={<IconButton icon="gear" label="Impostazioni" onClick={() => router.push("/settings")} data-track="profile.settings" />}
      />

      <div className={s.head}>
        <span className={s.avatar} aria-hidden="true">
          {identity.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- Strava/Garmin CDN host decided at runtime (see Avatar.tsx)
            <img src={identity.imageUrl} alt="" referrerPolicy="no-referrer" />
          ) : (
            initialOf(identity.name) || "P"
          )}
        </span>
        <p className={s.name}>{name}</p>
        {tagline && <p className={s.tagline}>{capitalize(tagline)}</p>}
      </div>

      <ul className={s.pstat} aria-label={`Numeri del ${stats.data?.year ?? "l'anno"}`}>
        <li>
          <b>{stats.data ? formatDistanceNumber(stats.data.km, units, 0) : stats.isPending ? <Skeleton width={64} height={30} /> : "—"}</b>
          <span>{units} quest&apos;anno</span>
        </li>
        <li>
          <b>{stats.data ? formatNumber(stats.data.runs) : stats.isPending ? <Skeleton width={44} height={30} /> : "—"}</b>
          <span>corse</span>
        </li>
        <li>
          <b>{stats.data ? formatNumber(stats.data.streak_weeks) : stats.isPending ? <Skeleton width={28} height={30} /> : "—"}</b>
          <span>{stats.data?.streak_weeks === 1 ? "settimana di fila" : "settimane di fila"}</span>
        </li>
      </ul>

      {stats.isError && <AppErrorState title="Statistiche non disponibili" error={stats.error} onRetry={() => stats.refetch()} />}

      <Card>
        <div className={s.cardHead}>
          <CardLabel>Record personali</CardLabel>
          <Link href="/profile/record" className={s.lnk} data-track="profile.records">
            Tutti
          </Link>
        </div>
        <ul className={s.pb}>
          {RECORD_ORDER.map(({ key, short, distance }) => {
            const label = distance == null ? short : formatDistance(distance, units, 2);
            const rec = records.data?.records[key];
            return (
              <li key={key}>
                {(() => {
                  const body = (
                    <>
                      <b>{records.isPending ? <Skeleton width="70%" height={22} /> : rec ? formatRaceTime(rec.time_s) : "—"}</b>
                      <span>{label}</span>
                    </>
                  );
                  return rec?.activity_id ? (
                    <Link href={`/forma/corsa/${rec.activity_id}`} className={s.pbLink} aria-label={`${label}, ${formatRaceTime(rec.time_s)}: apri la corsa`}>
                      {body}
                    </Link>
                  ) : (
                    body
                  );
                })()}
              </li>
            );
          })}
        </ul>
        {records.isError && <AppErrorState title="Record non disponibili" error={records.error} onRetry={() => records.refetch()} />}
      </Card>

      <Card variant="flat">
        <Row icon="flag" label="Obiettivo" sub={goal ? `${goal.name?.trim() || formatDistance(goal.distance_km, units, 2)}, ${formatDay(goal.race_date)}` : "Gara, tempo o costanza"} href="/week/goals" data-track="profile.goal" />
        <Row icon="user" label="Dati personali" sub="Età, altezza, peso, battito" href="/profile/dati" data-track="profile.data" />
        <Row icon="heart" label="Zone" sub="Battito e ritmo" href="/profile/zone" data-track="profile.zones" />
        <Row icon="bolt" label="Livello e adattamento" value={level.data ? capitalize(level.data.level_name) : undefined} href="/settings/level?from=%2Fprofile" data-track="profile.level" />
        <Row
          icon="shoe"
          label="Scarpe"
          value={activeShoes != null ? (activeShoes === 1 ? "1 attiva" : `${activeShoes} attive`) : undefined}
          sub={strava.data && !strava.data.connected ? "Da Strava, non collegato" : undefined}
          href="/shoes"
          data-track="profile.shoes"
        />
        <Row icon="spark" label="Crediti AI" sub={creditsSub} href="/profile/crediti" data-track="profile.credits" />
      </Card>

      <Card variant="flat">
        <Row icon="watch" label="Orologio" value={garmin.isError ? "Non disponibile" : garmin.data ? connectionLabel(garmin.data) : undefined} href="/profile/collegamenti" data-track="profile.watch" />
        <Row icon="link" label="Strava" value={strava.isError ? "Non disponibile" : strava.data ? connectionLabel(strava.data) : undefined} href="/profile/collegamenti" data-track="profile.strava" />
        <Row icon="sync" label="Sincronizzazione" sub={syncSub} href="/profile/orologio" data-track="profile.sync" />
      </Card>

      <Card variant="flat">
        <Row icon="sliders" label="Impostazioni" href="/settings" data-track="profile.settings-row" />
        <Row icon="shield" label="Privacy e account" href="/profile/privacy" data-track="profile.privacy" />
      </Card>
    </div>
  );
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
