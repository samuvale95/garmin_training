"use client";

import { useId } from "react";
import { Button, Card, EmptyState, LineArt, Row, ScreenHeader, Switch, useToast } from "@/components/v2";
import { useGarminDevice, useGarminPushStatus, useGarminStatus, useRefreshServerData } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useScreenReady } from "@/lib/useScreenReady";
import { formatAgo } from "./format";
import s from "./profile.module.css";

/** Orologio (mock-up `orologio`): what the sync with the watch does — which watch, when
 * it was last read, how many sessions are on its calendar, and whether old sessions are
 * removed only after asking. */
export function OrologioView() {
  const garmin = useGarminStatus();
  const on = garmin.data?.connected ?? false;
  const device = useGarminDevice(on);
  const push = useGarminPushStatus(on);
  const refresh = useRefreshServerData();
  const toast = useToast();
  const askBeforeDelete = usePassoStore((st) => st.prefs.chiediPrimaDiCancellare);
  const setPref = usePassoStore((st) => st.setPref);
  const askId = useId();
  useScreenReady(!garmin.isPending);

  const counts = push.data?.counts;
  const pushValue = counts ? `${counts.ok} scritte` : undefined;
  const pushSub = counts
    ? push.data?.running
      ? "Sto scrivendo adesso"
      : counts.pending || counts.failed
        ? [counts.pending ? `${counts.pending} in attesa` : null, counts.failed ? `${counts.failed} non riuscite` : null].filter(Boolean).join(", ")
        : "Tutte sul calendario dell'orologio"
    : undefined;

  return (
    <div className={s.screen}>
      <ScreenHeader title="Orologio" back="/profile" />
      {!garmin.isPending && !on ? (
        <EmptyState
          art="garmin"
          title="Orologio non collegato"
          body="Collegalo per leggere corse, sonno e HRV e scrivere le sedute sul suo calendario."
          action={
            <Button href="/connect-garmin?from=%2Fprofile" data-track="watch.connect">
              Collega l&apos;orologio
            </Button>
          }
        />
      ) : (
        <>
          <div className={s.art}>
            <LineArt name="garmin" size={120} />
          </div>
          <Card variant="flat">
            <Row icon="watch" label="Orologio" value={device.data?.device_name ?? "—"} />
            <Row icon="sync" label="Ultima lettura" value={device.data?.last_synced_at ? formatAgo(device.data.last_synced_at) : "—"} />
            <Row icon="piano" label="Sedute sul calendario" value={pushValue} sub={pushSub} />
          </Card>
          <Card variant="flat">
            <Row
              label={<span id={askId}>Chiedi prima di cancellare</span>}
              sub="Tolgo le sedute vecchie dall'orologio solo se confermi"
              trailing={<Switch checked={askBeforeDelete} aria-labelledby={askId} onChange={(v) => setPref("chiediPrimaDiCancellare", v)} data-track="watch.ask-before-delete" />}
            />
          </Card>
          <div className={s.actions}>
            <Button
              variant="secondary"
              icon="sync"
              busy={refresh.isPending}
              busyLabel="Leggo…"
              onClick={() => refresh.mutate(undefined, { onSuccess: () => toast.show("Dati aggiornati.") })}
              data-track="watch.refresh"
            >
              Leggi di nuovo adesso
            </Button>
          </div>
          {refresh.isError && (
            <p className={`${s.alert} ${s.alertPad}`} role="alert">
              Non sono riuscito ad aggiornare. Riprova.
            </p>
          )}
          <p className={s.foot}>Rilegge corse e valori da orologio e Strava. Non scrive niente sull&apos;orologio.</p>
        </>
      )}
    </div>
  );
}
