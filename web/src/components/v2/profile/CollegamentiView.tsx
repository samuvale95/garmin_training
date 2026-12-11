"use client";

import { Button, Card, Row, ScreenHeader, Tag } from "@/components/v2";
import { useDisconnectGarmin, useDisconnectStrava, useGarminDevice, useGarminStatus, useStravaStatus } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { capitalize, formatAgo } from "./format";
import s from "./profile.module.css";

/** Collegamenti (mock-up `collegamenti`): the watch account and Strava, reconnect or
 * disconnect. "Garmin" only on the account brand row; everything else says "orologio". */
export function CollegamentiView() {
  const garmin = useGarminStatus();
  const garminOn = garmin.data?.connected ?? false;
  const device = useGarminDevice(garminOn);
  const strava = useStravaStatus();
  const stravaOn = strava.data?.connected ?? false;
  const disconnectGarmin = useDisconnectGarmin();
  const disconnectStrava = useDisconnectStrava();
  useScreenReady(!garmin.isPending && !strava.isPending);

  const garminSub = !garmin.data
    ? garmin.isError
      ? "Stato non disponibile"
      : "Controllo…"
    : garminOn
      ? [device.data?.device_name, device.data?.last_synced_at ? `ultima lettura ${formatAgo(device.data.last_synced_at)}` : null].filter(Boolean).join(", ") || "Collegato"
      : garmin.data.cooldown_active
        ? "Troppi accessi, riprovo tra poco"
        : "Non collegato";

  return (
    <div className={s.screen}>
      <ScreenHeader title="Collegamenti" back="/profile" />
      <Card variant="flat">
        <Row
          icon="watch"
          label="Garmin Connect"
          sub={capitalize(garminSub)}
          trailing={garmin.data ? garminOn ? <Tag tone="ok">Attivo</Tag> : <Tag tone="warn">Da collegare</Tag> : undefined}
        />
      </Card>
      <Card variant="flat">
        <Row icon="link" label="Strava" sub={stravaOn ? "Solo lettura: corse e scarpe" : "Facoltativo: scarpe e confronto delle corse"} trailing={strava.data ? stravaOn ? <Tag tone="ok">Attivo</Tag> : <Tag>Non collegato</Tag> : undefined} />
      </Card>
      {(disconnectGarmin.isError || disconnectStrava.isError) && (
        <p className={`${s.alert} ${s.alertPad}`} role="alert">
          Non sono riuscito a scollegare. Riprova.
        </p>
      )}

      <div className={s.actions}>
        <Button variant="secondary" icon="watch" href="/connect-garmin?from=%2Fprofile" data-track="links.reconnect-watch">
          {garminOn ? "Ricollega l'orologio" : "Collega l'orologio"}
        </Button>
        {stravaOn ? (
          <Button variant="ghost" busy={disconnectStrava.isPending} busyLabel="Scollego…" onClick={() => disconnectStrava.mutate()} data-track="links.disconnect-strava">
            Scollega Strava
          </Button>
        ) : (
          <Button variant="secondary" icon="link" href="/connect-strava" data-track="links.connect-strava">
            Collega Strava
          </Button>
        )}
        {garminOn && (
          <Button variant="ghost" busy={disconnectGarmin.isPending} busyLabel="Scollego…" onClick={() => disconnectGarmin.mutate()} data-track="links.disconnect-watch">
            Scollega l&apos;orologio
          </Button>
        )}
      </div>
      <p className={s.foot}>Scollegando l&apos;orologio le sedute già scritte restano sul suo calendario.</p>
    </div>
  );
}
