"use client";

import { Card, Row, ScreenHeader, Segmented, Switch } from "@/components/v2";
import { useIsAdmin } from "@/lib/agents";
import { confirm as hapticConfirm, hapticsEnabled } from "@/lib/haptics";
import { useMounted } from "@/lib/hydration";
import { useSettings } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useTheme, type ThemePref } from "@/lib/theme";
import type { UnitsSetting } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel } from "./parts";
import { SettingsSync } from "./SettingsSync";
import { useSettingsWrite } from "./useSettingsWrite";
import pkg from "../../../../package.json";
import s from "./profile.module.css";

const UNITS: { value: UnitsSetting; label: string }[] = [
  { value: "km", label: "km e min/km" },
  { value: "mi", label: "miglia" },
];

const THEMES: { value: ThemePref; label: string }[] = [
  { value: "auto", label: "Automatico" },
  { value: "carta", label: "Chiaro" },
  { value: "grafite", label: "Grafite" },
  { value: "notte", label: "Notte" },
];

/** Impostazioni (mock-up `impostazioni`): units, theme, notifications, language,
 * vibration. Theme and vibration apply on this device at once and are stored on the
 * server too (`/settings`), which wins on the next start (SettingsSync). */
export function ImpostazioniView() {
  // Every control renders from the first paint with the local value; the server's fills in.
  useScreenReady(true);
  const settings = useSettings();
  const { pref } = useTheme();
  const { write, error } = useSettingsWrite();
  const mounted = useMounted();
  const { data: admin } = useIsAdmin();
  const lessMotion = usePassoStore((st) => st.prefs.menoMovimento);
  const setPref = usePassoStore((st) => st.setPref);

  const units = settings.data?.units ?? "km";
  const haptics = settings.data?.haptics ?? (mounted ? hapticsEnabled() : true);

  return (
    <div className={s.screen}>
      <SettingsSync />
      <ScreenHeader title="Impostazioni" back="/profile" />

      <Card>
        <CardLabel>Unità</CardLabel>
        <Segmented label="Unità" options={UNITS} value={units} onChange={(v) => write({ units: v })} track="settings.units" />
        <CardLabel gap>Tema</CardLabel>
        <Segmented label="Tema" options={THEMES} value={pref} onChange={(v) => write({ theme: v })} track="settings.theme" className={s.seg4} />
        {pref === "auto" && <p className={s.note}>Chiaro di giorno, Grafite quando il telefono è in modalità scura.</p>}
        {error && (
          <p className={s.alert} role="alert">
            Non sono riuscito a salvare sul server. Su questo telefono la scelta resta.
          </p>
        )}
      </Card>

      <Card variant="flat">
        <Row icon="bell" label="Notifiche" sub="Promemoria, check-in, settimana" href="/settings/notifiche" data-track="settings.notifications" />
        <Row icon="globe" label="Lingua" value="Italiano" />
          <Row
            icon="sliders"
            label={<span id="set-haptics">Vibrazione</span>}
            sub="Sui grafici e sui cursori"
            trailing={
              <Switch
                checked={haptics}
                aria-labelledby="set-haptics"
                onChange={(on) => {
                  write({ haptics: on });
                  if (on) hapticConfirm(document.querySelector('[data-track="settings.haptics"]'));
                }}
                data-track="settings.haptics"
              />
            }
          />
        <Row
          icon="move"
          label={<span id="set-motion">Meno movimento</span>}
          sub="Riduce animazioni e transizioni"
          trailing={<Switch checked={lessMotion} aria-labelledby="set-motion" onChange={(on) => setPref("menoMovimento", on)} data-track="settings.less-motion" />}
        />
        {admin?.is_admin && <Row icon="spark" label="Agenti" sub="Proposte, esecuzioni e budget" href="/settings/agents" data-track="settings.agents" />}
      </Card>

      <p className={s.foot}>Passo {pkg.version}</p>
    </div>
  );
}
