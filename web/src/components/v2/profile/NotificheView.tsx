"use client";

import { useId, useState } from "react";
import { Button, Card, Row, RowGroup, ScreenHeader, Switch } from "@/components/v2";
import { AppErrorState, ScreenSkeleton } from "@/components/v2/global-states";
import { ApiError } from "@/lib/apiClient";
import { askPermission, useEnablePush, useLocalPush, usePushConfig, useRemovePushDevice, useTestPush, type LocalPush, type PushConfig } from "@/lib/push";
import { useSettings } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import type { NotificationSettings } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { LoadError, SaveError } from "./parts";
import { useSettingsWrite } from "./useSettingsWrite";
import s from "./profile.module.css";

type Flag = Exclude<keyof NotificationSettings, "reminder_time">;

/** Notifiche (mock-up `notifiche`): this device's subscription, then what to be told,
 * one switch each (`/settings.notifications`). Without server keys there are no switches.
 * The in-app warning next to a session stays a local preference (store
 * `avvisamiSeIlCorpoNonRegge`). */
export function NotificheView() {
  const settings = useSettings();
  const push = usePushConfig();
  const local = useLocalPush();
  useScreenReady(!settings.isPending && !push.isPending);
  const { write, error, pending, retry } = useSettingsWrite();
  const warnBody = usePassoStore((st) => st.prefs.avvisamiSeIlCorpoNonRegge);
  const setPref = usePassoStore((st) => st.setPref);
  const timeId = useId();
  const [time, setTime] = useState<string | null>(null);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Notifiche" back="/settings" />
      {settings.isPending || push.isPending ? (
        <ScreenSkeleton variant="forma" />
      ) : settings.isError ? (
        <AppErrorState title="Notifiche non disponibili" error={settings.error} onRetry={() => settings.refetch()} />
      ) : (
        (() => {
          const n = settings.data.notifications;
          const flag = (key: Flag, label: string, sub: string) => (
            <FlagRow key={key} label={label} sub={sub} checked={n[key]} disabled={pending} onChange={(on) => write({ notifications: { [key]: on } })} track={`notifications.${key}`} />
          );
          // A time from noon on is the evening before; an earlier one the same morning.
          const reminderWhen = n.reminder_time >= "12:00" ? "Il giorno prima" : "La mattina stessa";
          return (
            <>
              {!push.data ? (
                <LoadError title="Non riesco a controllare le notifiche" onRetry={() => push.refetch()} track="notifications.config" />
              ) : !push.data.available ? (
                <Card variant="flat">
                  <p className={s.note} role="status">Le notifiche non sono disponibili: questo server non è configurato per inviarle.</p>
                </Card>
              ) : (
                <>
                  <Devices config={push.data} local={local.data} />

                  <RowGroup label="Cosa ricevere">
                    {flag("reminder", "Promemoria seduta", `${reminderWhen}, alle ${n.reminder_time}`)}
                    {n.reminder && (
                      <Row
                        label={<label htmlFor={timeId}>Ora del promemoria</label>}
                        trailing={
                          <input
                            id={timeId}
                            type="time"
                            className={s.time}
                            value={time ?? n.reminder_time}
                            disabled={pending}
                            onChange={(event) => setTime(event.target.value)}
                            onBlur={() => {
                              if (time && time !== n.reminder_time) void write({ notifications: { reminder_time: time } });
                              setTime(null);
                            }}
                            data-track="notifications.reminder-time"
                          />
                        }
                      />
                    )}
                    {flag("checkin", "Check-in dopo la corsa", "Quando la corsa di oggi arriva in Passo")}
                    {flag("plan_changes", "Cambi al piano", "Quando c’è una modifica da vedere")}
                    {flag("weekly_summary", "Riepilogo della settimana", "La domenica alle 19:00")}
                  </RowGroup>
                  {error && <SaveError onRetry={retry} />}
                  <p className={s.foot}>Valgono per tutti i tuoi dispositivi con le notifiche attive. Orari italiani.</p>
                </>
              )}

              <RowGroup label="Nell'app">
                <FlagRow
                  label="Avvisami se il corpo non regge"
                  sub="Un avviso accanto alla seduta quando i valori del mattino sono bassi"
                  checked={warnBody}
                  onChange={(on) => setPref("avvisamiSeIlCorpoNonRegge", on)}
                  track="notifications.body-warning"
                />
              </RowGroup>
            </>
          );
        })()
      )}
    </div>
  );
}

/** This device (turn on, try, turn off) and the other ones that receive notifications. */
function Devices({ config, local }: { config: PushConfig; local: LocalPush | undefined }) {
  const enable = useEnablePush();
  const remove = useRemovePushDevice();
  const test = useTestPush();
  const here = local?.serverKey === config.public_key ? config.devices.find((d) => d.endpoint_hash === local?.endpointHash) : undefined;
  const active = here && local?.permission === "granted" ? here : undefined;
  const others = config.devices.filter((d) => d.id !== here?.id);

  return (
    <>
      <Card variant="flat">
        <h2 className={`t-lbl ${s.cardLbl}`}>Su questo dispositivo</h2>
        {!local ? (
          <p className={s.note} role="status">Controllo il dispositivo…</p>
        ) : local.support === "ios-install" ? (
          <p className={s.note}>
            Su iPhone e iPad le notifiche arrivano solo a Passo aggiunta alla schermata Home: in Safari tocca Condividi, poi «Aggiungi alla schermata Home», e apri Passo da lì (serve iOS 16.4 o successivo).
          </p>
        ) : local.support === "unsupported" ? (
          <p className={s.note}>Questo browser non supporta le notifiche.</p>
        ) : local.permission === "denied" ? (
          <p className={s.note} role="status">
            Le notifiche sono bloccate. Consentile a Passo nelle impostazioni del browser o del telefono, poi torna qui.
          </p>
        ) : active ? (
          <>
            <p className={s.note} role="status">
              <span className={s.okText}>Attive.</span>
              {test.data && (test.data.sent ? " Prova inviata." : " La prova non è partita.")}
            </p>
            <div className={s.retry}>
              <Button variant="secondary" busy={test.isPending} busyLabel="Invio…" onClick={() => test.mutate(active.id)} data-track="notifications.test">
                Invia una prova
              </Button>
              <Button variant="ghost" busy={remove.isPending} onClick={() => remove.mutate({ id: active.id, thisDevice: true })} data-track="notifications.disable">
                Disattiva qui
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className={s.note} role="status">
              {enable.data === "default" ? "Permesso non concesso: tocca di nuovo per scegliere." : "Spente. Il browser ti chiederà il permesso."}
            </p>
            <div className={s.retry}>
              <Button busy={enable.isPending} busyLabel="Attivo…" onClick={() => enable.mutate({ permission: askPermission(), config })} data-track="notifications.enable">
                Attiva le notifiche
              </Button>
            </div>
          </>
        )}
        {enable.isError && <p className={s.alert} role="alert">{reason(enable.error, "Attivazione non riuscita. Riprova.")}</p>}
        {test.isError && <p className={s.alert} role="alert">{reason(test.error, "Prova non riuscita. Riprova.")}</p>}
        {remove.isError && <p className={s.alert} role="alert">Non sono riuscito a disattivarle. Riprova.</p>}
      </Card>

      {others.length > 0 && (
        <RowGroup label="Altri dispositivi">
          {others.map((d) => (
            <Row
              key={d.id}
              label={d.label ?? "Dispositivo"}
              sub={`Aggiunto il ${new Date(d.created_at).toLocaleDateString("it-IT", { day: "numeric", month: "long" })}`}
              trailing={
                <Button variant="ghost" inline busy={remove.isPending && remove.variables?.id === d.id} onClick={() => remove.mutate({ id: d.id, thisDevice: false })} data-track="notifications.remove-device">
                  Rimuovi
                </Button>
              }
            />
          ))}
        </RowGroup>
      )}
    </>
  );
}

/** The server's own sentence when it has one; browser errors are not for the user. */
function reason(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

function FlagRow({ label, sub, checked, onChange, track, disabled }: { label: string; sub: string; checked: boolean; onChange: (on: boolean) => void; track: string; disabled?: boolean }) {
  const id = useId();
  return <Row label={<span id={id}>{label}</span>} sub={sub} trailing={<Switch checked={checked} aria-labelledby={id} disabled={disabled} onChange={onChange} data-track={track} />} />;
}
