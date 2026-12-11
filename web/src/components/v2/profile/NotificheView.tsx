"use client";

import { useId } from "react";
import { Card, Row, RowGroup, ScreenHeader, Switch } from "@/components/v2";
import { useSettings } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import type { NotificationSettings } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { LoadError, LoadingCards } from "./parts";
import { SettingsSync } from "./SettingsSync";
import { useSettingsWrite } from "./useSettingsWrite";
import s from "./profile.module.css";

type Flag = Exclude<keyof NotificationSettings, "reminder_time">;

/** Notifiche (mock-up `notifiche`): each one switches off on its own; only useful ones.
 * Stored in `/settings.notifications`. The in-app warning next to a session stays a
 * local preference (store `avvisamiSeIlCorpoNonRegge`). */
export function NotificheView() {
  const settings = useSettings();
  useScreenReady(!settings.isPending);
  const { write, error } = useSettingsWrite();
  const warnBody = usePassoStore((st) => st.prefs.avvisamiSeIlCorpoNonRegge);
  const setPref = usePassoStore((st) => st.setPref);
  const timeId = useId();

  return (
    <div className={s.screen}>
      <SettingsSync />
      <ScreenHeader title="Notifiche" back="/settings" />
      {settings.isPending ? (
        <LoadingCards count={1} height={260} />
      ) : settings.isError ? (
        <LoadError title="Non riesco a leggere le notifiche" onRetry={() => settings.refetch()} track="notifications" />
      ) : (
        (() => {
          const n = settings.data.notifications;
          const flag = (key: Flag, label: string, sub: string) => (
            <FlagRow key={key} label={label} sub={sub} checked={n[key]} onChange={(on) => write({ notifications: { [key]: on } })} track={`notifications.${key}`} />
          );
          return (
            <>
              <Card variant="flat">
                {flag("reminder", "Seduta di domani", `La sera prima alle ${n.reminder_time}`)}
                {n.reminder && (
                  <Row
                    label={<label htmlFor={timeId}>Ora del promemoria</label>}
                    trailing={
                      <input
                        id={timeId}
                        type="time"
                        className={s.time}
                        value={n.reminder_time}
                        onChange={(e) => {
                          if (/^\d{2}:\d{2}$/.test(e.target.value)) write({ notifications: { reminder_time: e.target.value } });
                        }}
                        data-track="notifications.reminder-time"
                      />
                    }
                  />
                )}
                {flag("checkin", "Check-in dopo la corsa", "Appena arriva la corsa")}
                {flag("plan_changes", "Cambi al piano", "Quando adatto o sposto una seduta")}
                {flag("weekly_summary", "Settimana completa", "Il riepilogo della settimana")}
              </Card>
              {error && (
                <p className={`${s.alert} ${s.alertPad}`} role="alert">
                  Non sono riuscito a salvare. Riprova.
                </p>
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
              <p className={s.foot}>Solo quelle utili, nessuna pubblicità.</p>
            </>
          );
        })()
      )}
    </div>
  );
}

function FlagRow({ label, sub, checked, onChange, track }: { label: string; sub: string; checked: boolean; onChange: (on: boolean) => void; track: string }) {
  const id = useId();
  return <Row label={<span id={id}>{label}</span>} sub={sub} trailing={<Switch checked={checked} aria-labelledby={id} onChange={onChange} data-track={track} />} />;
}
