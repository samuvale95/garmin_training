"use client";

import { useStoredForm } from "@/lib/storedForm";
import { Button, Card, Field, Row, RowGroup, ScreenHeader, Segmented, Switch } from "@/components/v2";
import { AppErrorState, ScreenSkeleton } from "@/components/v2/global-states";
import { useIsAdmin } from "@/lib/agents";
import { useSettings } from "@/lib/queries";
import type { UserSettings, UnitsSetting } from "@/lib/types";
import { usePassoStore } from "@/lib/store";
import type { ThemePref } from "@/lib/theme";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel, SaveError } from "./parts";
import { useSettingsWrite } from "./useSettingsWrite";
import s from "./profile.module.css";

const UNITS: { value: UnitsSetting; label: string }[] = [
  { value: "km", label: "km e min/km" },
  { value: "mi", label: "mi e min/mi" },
];

const THEMES: { value: ThemePref; label: string }[] = [
  { value: "auto", label: "Automatico" },
  { value: "carta", label: "Carta" },
  { value: "grafite", label: "Grafite" },
  { value: "notte", label: "Notte" },
];

function NameField({ name, save, pending }: { name: string; save: (name: string | null) => Promise<boolean>; pending: boolean }) {
  const form = useStoredForm("nome", name);
  const value = form.value;
  return (
    <form className={s.settingsForm} onSubmit={async (event) => {
      event.preventDefault();
      // A failed save keeps what was typed, so it can be sent again.
      if (await save(value.trim() || null)) form.reset();
    }}>
      <Field label="Nome" autoComplete="nickname" maxLength={80} placeholder="Nome del profilo" value={value}
        disabled={pending} onChange={(event) => form.setValue(event.target.value)} />
      <p className={s.note}>Lascia vuoto per usare il nome del profilo collegato.</p>
      <Button type="submit" variant="secondary" disabled={value.trim() === name} busy={pending} busyLabel="Salvo…">Salva nome</Button>
    </form>
  );
}

export function ImpostazioniView() {
  const settings = useSettings();
  const data: UserSettings | undefined = settings.data;
  const { write, failed, pending, retry } = useSettingsWrite();
  const { data: admin } = useIsAdmin();
  const lessMotion = usePassoStore((st) => st.prefs.menoMovimento);
  const setPref = usePassoStore((st) => st.setPref);
  useScreenReady(!settings.isPending);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Impostazioni" back="/profile" />
      {settings.isPending && <ScreenSkeleton variant="forma" label="Carico le impostazioni" />}
      {!data && settings.isError && <AppErrorState title="Impostazioni non disponibili" error={settings.error} onRetry={() => settings.refetch()} />}
      {data && (
        <Card>
          <CardLabel>Profilo</CardLabel>
          <NameField name={data.display_name ?? ""} pending={pending} save={(display_name) => write({ display_name })} />
          <Row icon="user" label="Dati personali" href="/profile/dati" />
          {failed?.display_name !== undefined && <SaveError onRetry={retry} />}
        </Card>
      )}

      <RowGroup label="Allenamento">
        <Row icon="piano" label="Disponibilità" href="/settings/disponibilita" />
        <Row icon="flag" label="Obiettivo" href="/week/goals" />
        <Row icon="bolt" label="Livello e adattamento" href="/settings/level" />
        <Row icon="heart" label="Zone" sub="Frequenza cardiaca e passo" href="/profile/zone?from=%2Fsettings" />
      </RowGroup>
      <RowGroup label="Collegamenti">
        <Row icon="link" label="Garmin e Strava" href="/profile/collegamenti?from=%2Fsettings" />
        <Row icon="spark" label="Client AI (MCP)" href="/settings/mcp" />
      </RowGroup>
      <RowGroup label="Notifiche">
        <Row icon="bell" label="Promemoria e avvisi" href="/settings/notifiche" />
      </RowGroup>
      <RowGroup label="Aspetto">
        {data && (
          <fieldset className={s.appearance} disabled={pending} aria-busy={pending}>
            <Segmented label="Tema" options={THEMES} value={data.theme} onChange={(theme) => write({ theme })} className={s.seg4} />
            <Segmented label="Unità" options={UNITS} value={data.units} onChange={(units) => write({ units })} />
          </fieldset>
        )}
        <Row icon="move" label="Meno movimento" sub="Riduce animazioni e transizioni su questo dispositivo"
          trailing={<Switch label="Meno movimento" checked={lessMotion} onChange={(on) => setPref("menoMovimento", on)} />} />
        {data && <Row icon="sliders" label="Vibrazione"
          trailing={<Switch label="Vibrazione" checked={data.haptics} disabled={pending} onChange={(haptics) => write({ haptics })} />} />}
        {failed && failed.display_name === undefined && <div className={s.appearance}><SaveError onRetry={retry} /></div>}
      </RowGroup>
      <RowGroup label="Dati e privacy">
        <Row icon="shield" label="Esportazioni e privacy" href="/profile/privacy?from=%2Fsettings" />
      </RowGroup>
      <RowGroup label="Account">
        <Row icon="logout" label="Esci o elimina l’account" href="/settings/account" />
        {admin?.is_admin && <Row icon="spark" label="Agenti" href="/settings/agents" />}
      </RowGroup>
    </div>
  );
}
