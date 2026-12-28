"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, Field, ScreenHeader, useToast } from "@/components/v2";
import { AppErrorState, ScreenSkeleton } from "@/components/v2/global-states";
import { ErrorNotice } from "@/components/ErrorNotice";
import { describeError } from "@/lib/errorText";
import { apiGet, apiPatch } from "@/lib/apiClient";
import { formatPaceMinSec, formatPaceValue, parsePaceMinSec } from "@/lib/format";
import { useDisplayUnits, type DisplayUnits } from "@/lib/settings";
import type { ZoneSetting, ZoneSettings, ZoneSettingsPatch } from "@/lib/types";
import { useStoredForm } from "@/lib/storedForm";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel, SaveError } from "./parts";
import s from "./profile.module.css";

const KEY = ["settings-zones"];
const ZONES = [s.z1, s.z2, s.z3, s.z4, s.z5];

export function ZoneView({ back = "/profile" }: { back?: string }) {
  const units = useDisplayUnits();
  const zones = useQuery({ queryKey: KEY, queryFn: ({ signal }) => apiGet<ZoneSettings>("/settings/zones", undefined, signal) });
  useScreenReady(!zones.isPending);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Zone di allenamento" back={back} />
      {zones.isPending && <ScreenSkeleton variant="forma" />}
      {zones.isError && <AppErrorState error={zones.error} onRetry={() => zones.refetch()} />}
      {zones.data && (
        <>
          <ZoneEditor key={`hr-${zones.data.hr.mode}-${zones.data.hr.bounds}`} kind="hr" setting={zones.data.hr} units={units} />
          <ZoneEditor key={`pace-${units}-${zones.data.pace.mode}-${zones.data.pace.bounds}`} kind="pace" setting={zones.data.pace} units={units} />
        </>
      )}
    </div>
  );
}

function ZoneEditor({ kind, setting, units }: { kind: "hr" | "pace"; setting: ZoneSetting; units: DisplayUnits }) {
  const client = useQueryClient();
  const toast = useToast();
  const hr = kind === "hr";
  const key = hr ? "hr_upper_bpm" : "pace_upper_sec_per_km";
  const starting = ZONES.slice(0, 4).map((_, index) => {
    const value = setting.bounds?.[index];
    return value == null ? "" : hr ? String(value) : formatPaceMinSec(value, units);
  });
  const form = useStoredForm(`zone:${kind}${hr ? "" : `:${units}`}`, starting);
  const { value: values, setValue: setValues } = form;
  const [failed, setFailed] = useState<{ bounds: number[] | null } | null>(null);
  const save = useMutation({
    mutationKey: KEY,
    scope: { id: "settings-zones" },
    mutationFn: (patch: ZoneSettingsPatch) => apiPatch<ZoneSettings>("/settings/zones", patch),
  });
  const advice = failed ? describeError(save.error, "Non sono riuscito a salvare le zone. Riprova.") : null;
  const parsed = values.map((value, index) => {
    if (value === starting[index] && setting.bounds) return setting.bounds[index];
    return hr ? (/^\d+$/.test(value.trim()) ? Number(value) : null) : parsePaceMinSec(value, units);
  });
  const valid = parsed.every((value, index) => {
    const previous = parsed[index - 1];
    return value != null && value >= 1 && value <= (hr ? 250 : 3600)
      && (index === 0 || (previous != null && (hr ? value > previous : value < previous)));
  });
  const changed = values.some((value, index) => value !== starting[index]);
  const bounds = valid ? parsed.filter((value): value is number => value !== null) : null;
  const preview = changed ? bounds : setting.bounds;

  async function submit(next: number[] | null) {
    setFailed(null);
    try {
      const updated = await save.mutateAsync({ [key]: next });
      form.reset();
      client.setQueryData(KEY, updated);
      void client.invalidateQueries({ queryKey: ["coach"] });
      void client.invalidateQueries({ queryKey: ["body"] });
      toast.show("Zone salvate.");
    } catch {
      setFailed({ bounds: next });
    }
  }

  return (
    <Card>
      <CardLabel>{hr ? "Frequenza cardiaca" : "Passo"}</CardLabel>
      <p className={s.note}>{setting.mode === "manual" ? "Limiti manuali" : "Limiti automatici"}</p>
      <form className={s.settingsForm} onSubmit={(event) => {
        event.preventDefault();
        if (bounds) void submit(bounds);
      }}>
        <p className={s.note}>{hr ? "Inserisci quattro limiti crescenti, da 1 a 250 bpm." : `Inserisci quattro limiti decrescenti in min/${units}, per esempio 6:30.`}</p>
        <div className={s.nums2}>
          {values.map((value, index) => (
            <Field key={index} label={`Limite Z${hr ? index + 1 : index + 2}`} value={value}
              unit={hr ? "bpm" : `min/${units}`} inputMode={hr ? "numeric" : "text"} disabled={save.isPending}
              onChange={(event) => setValues(values.map((current, position) => position === index ? event.target.value : current))} />
          ))}
        </div>
        {changed && !valid && <p className={s.alert} role="status">Controlla i quattro limiti e il loro ordine.</p>}
        {preview ? (
          <ul className={s.zones} aria-label="Anteprima delle fasce">
            {ZONES.map((color, index) => (
              <li className={s.zone} key={color}>
                <i className={color} aria-hidden="true" />
                <b>Z{index + 1}</b>
                <span>{zoneRange(preview, index, hr, units)}</span>
              </li>
            ))}
          </ul>
        ) : !changed && <p className={s.note}>Servono altre attività per calcolare le fasce.</p>}
        <Button type="submit" disabled={!valid || (!changed && setting.mode === "manual")} busy={save.isPending} busyLabel="Salvo…">Salva limiti</Button>
        {setting.mode === "manual" && <Button variant="secondary" disabled={save.isPending} onClick={() => submit(null)}>Torna all’automatico</Button>}
        {failed && advice && (advice.action
          ? <ErrorNotice advice={advice} className={s.alert} />
          : <SaveError onRetry={() => submit(failed.bounds)}>{advice.message}</SaveError>)}
      </form>
    </Card>
  );
}

function zoneRange(bounds: number[], index: number, hr: boolean, units: DisplayUnits): string {
  if (hr) {
    if (index === 0) return `fino a ${bounds[0]} bpm`;
    const low = bounds[index - 1] + 1;
    return index === 4 ? `da ${low} bpm` : `${low}–${bounds[index]} bpm`;
  }
  const pace = (value: number) => formatPaceValue(value, units);
  if (index === 0) return `oltre ${pace(bounds[0])}`;
  if (index === 4) return `fino a ${pace(bounds[3])}`;
  return `oltre ${formatPaceMinSec(bounds[index], units)} · fino a ${pace(bounds[index - 1])}`;
}
