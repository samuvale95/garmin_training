"use client";

import { useState } from "react";
import { Button, Card, Row, ScreenHeader, Sheet, Tag, useToast, type IconName } from "@/components/v2";
import { AppErrorState, ScreenSkeleton } from "@/components/v2/global-states";
import { withReturnTo } from "@/lib/navigation";
import { useDisconnectGarmin, useDisconnectStrava, useGarminDevice, useGarminPushStatus, useGarminStatus, useStravaStatus } from "@/lib/queries";
import { connectionLabel, type ConnectionStatus } from "@/lib/settings";
import { useScreenReady } from "@/lib/useScreenReady";
import { formatAgo } from "./format";
import s from "./profile.module.css";

type Provider = "Garmin Connect" | "Strava";

function ProviderCard({ name, icon, data, error, retry, from, disconnect, details, cooldown }: {
  name: Provider;
  icon: IconName;
  data?: ConnectionStatus;
  error: unknown;
  retry: () => void;
  from: string;
  disconnect: () => void;
  details?: string;
  cooldown?: boolean;
}) {
  if (!data && !error) return <ScreenSkeleton variant="forma" label={`Controllo ${name}`} />;
  if (error || !data) {
    return <AppErrorState title={`${name} non disponibile`} error={error} onRetry={retry} />;
  }

  const status = connectionLabel(data);
  const active = data.connected && !data.needs_reconnect;
  const href = withReturnTo(name === "Strava" ? "/connect-strava" : "/connect-garmin", from);
  const push = typeof data.last_push_at === "string" ? `Ultimo invio ${formatAgo(data.last_push_at)}`
    : data.last_push_at === null ? "Nessun invio registrato" : null;

  return (
    <Card>
      <Row icon={icon} label={name} sub={[details, push].filter(Boolean).join(details?.endsWith(".") ? " " : " · ") || undefined}
        trailing={<Tag tone={active ? "ok" : "warn"}>{status}</Tag>} />
      <div className={s.formActions}>
        <Button variant="secondary" href={href} disabled={cooldown}>{active || data.needs_reconnect ? "Ricollega" : "Collega"}</Button>
        {(data.connected || data.needs_reconnect) && <Button variant="ghost" onClick={disconnect}>Scollega</Button>}
      </div>
      {cooldown && <p className={s.note}>Garmin ha limitato gli accessi. Riprova tra poco.</p>}
    </Card>
  );
}

export function CollegamentiView({ back = "/profile" }: { back?: string }) {
  const garmin = useGarminStatus(true);
  useGarminPushStatus(garmin.data?.connected ?? false, true);
  const device = useGarminDevice(garmin.data?.connected ?? false);
  const strava = useStravaStatus();
  const disconnectGarmin = useDisconnectGarmin();
  const disconnectStrava = useDisconnectStrava();
  const [selected, setSelected] = useState<Provider | null>(null);
  const toast = useToast();
  const from = withReturnTo("/profile/collegamenti", back);
  const action = selected === "Strava" ? disconnectStrava : disconnectGarmin;
  useScreenReady(!garmin.isPending && !strava.isPending);

  function close() {
    if (action.isPending) return;
    action.reset();
    setSelected(null);
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Collegamenti" back={back} />
      <p className={s.lead}>Puoi creare, importare e seguire il piano in Passo anche senza collegamenti.</p>
      <ProviderCard name="Garmin Connect" icon="watch" data={garmin.data} error={garmin.error} retry={() => garmin.refetch()}
        from={from} disconnect={() => setSelected("Garmin Connect")} cooldown={garmin.data?.cooldown_active}
        details={[device.data?.device_name, device.data?.last_synced_at && `Ultima lettura ${formatAgo(device.data.last_synced_at)}`].filter(Boolean).join(" · ") || "Invia le sedute all’orologio e leggi le attività."} />
      <ProviderCard name="Strava" icon="link" data={strava.data} error={strava.error} retry={() => strava.refetch()}
        from={from} disconnect={() => setSelected("Strava")}
        details={strava.data?.last_sync_at ? `Ultima lettura ${formatAgo(strava.data.last_sync_at)}` : "Leggi corse e scarpe."} />

      <Sheet open={selected !== null} onClose={close} title={`Scollegare ${selected ?? "il servizio"}?`}
        footer={
          <div className={s.sheetActions}>
            <Button busy={action.isPending} busyLabel="Scollego…" onClick={() => action.mutate(undefined, {
              onSuccess: () => { setSelected(null); toast.show("Servizio scollegato."); },
            })}>{action.isError ? "Riprova" : "Scollega"}</Button>
            <Button variant="ghost" disabled={action.isPending} onClick={close}>Annulla</Button>
          </div>
        }>
        <p className={s.sheetText}>{selected === "Strava" ? "Passo interromperà la lettura di corse e scarpe." : "Passo interromperà gli invii e le letture. Le sedute già inviate restano sul calendario Garmin."}</p>
        {action.isError && <p className={s.alert} role="alert">Non riesco a scollegare il servizio.</p>}
      </Sheet>
    </div>
  );
}
