"use client";

import { Button, Card, Field, ScreenHeader, useToast } from "@/components/v2";
import { AppErrorState, ScreenSkeleton } from "@/components/v2/global-states";
import { ApiError } from "@/lib/apiClient";
import { MAX_SPLIT_MINUTES, settingsAvailabilityPayload, splitTimeFields } from "@/lib/availability";
import { useProgramConstraints, useSaveProgramConstraints, type ProgramConstraints } from "@/lib/programDrafts";
import { useStoredForm } from "@/lib/storedForm";
import { useScreenReady } from "@/lib/useScreenReady";
import { SaveError } from "@/components/v2/profile/parts";
import s from "@/components/v2/profile/profile.module.css";

const DAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];

function AvailabilityForm({ data, reload }: { data: ProgramConstraints; reload: () => void }) {
  const save = useSaveProgramConstraints();
  const toast = useToast();
  const form = useStoredForm("disponibilita", {
    days: data.available_days ?? DAYS.map((_, day) => day),
    minutes: String(data.max_daily_minutes ?? ""),
    ...splitTimeFields(data),
    sessions: String(data.max_sessions_per_day ?? ""),
  });
  const { days, minutes, sessions, weekday, weekend } = form.value;
  const stale = save.error instanceof ApiError && save.error.status === 409;

  async function submit() {
    const payload = settingsAvailabilityPayload(data.revision, form.value);
    if (!payload) return;
    try {
      await save.mutateAsync(payload);
      form.reset();
      toast.show("Disponibilità salvata.");
    } catch {
      // The form shows the failure and keeps the inputs available for retry.
    }
  }

  return (
    <Card>
      <form className={s.settingsForm} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <fieldset className={s.checks} disabled={save.isPending}>
          <legend>Giorni in cui puoi allenarti</legend>
          {DAYS.map((label, day) => (
            <label key={day}>
              <input type="checkbox" checked={days.includes(day)} onChange={(event) => {
                form.set("days", event.target.checked ? [...days, day].sort((a, b) => a - b) : days.filter((d) => d !== day));
              }} />
              {label}
            </label>
          ))}
        </fieldset>
        {days.length === 0 && <p className={s.alert} role="alert">Scegli almeno un giorno: senza, la disponibilità non viene salvata.</p>}
        <Field label="Minuti per ogni giorno feriale" type="number" min={1} max={MAX_SPLIT_MINUTES} step={1} value={weekday} onChange={(event) => form.set("weekday", event.target.value)} disabled={save.isPending} />
        <Field label="Minuti per ogni giorno del weekend" type="number" min={1} max={MAX_SPLIT_MINUTES} step={1} value={weekend} onChange={(event) => form.set("weekend", event.target.value)} disabled={save.isPending} />
        <Field label="Minuti al giorno (limite generale)" type="number" min={0.1} step="any" value={minutes} onChange={(event) => form.set("minutes", event.target.value)} disabled={save.isPending}
          hint="Se imposti anche questo limite, vale il più basso tra quello generale e quello del giorno." />
        <Field label="Sedute al giorno" type="number" min={1} max={10} value={sessions} onChange={(event) => form.set("sessions", event.target.value)} disabled={save.isPending} />
        <p className={s.note}>Lascia vuoti i limiti facoltativi.</p>
        <Button type="submit" busy={save.isPending} busyLabel="Salvo…" disabled={stale || days.length === 0} disabledReason={days.length === 0 ? "form_non_valido" : undefined}>{save.isError && !stale ? "Riprova" : "Salva disponibilità"}</Button>
        {stale ? <SaveError onRetry={reload}>La disponibilità è cambiata. Ricarica prima di salvare.</SaveError>
          : save.isError && <p className={s.alert} role="alert">Salvataggio non riuscito.</p>}
      </form>
    </Card>
  );
}

export default function AvailabilityPage() {
  const query = useProgramConstraints();
  useScreenReady(!query.isPending);
  return (
    <div className={s.screen}>
      <ScreenHeader title="Disponibilità" back="/settings" />
      {query.isPending && <ScreenSkeleton variant="forma" />}
      {query.isError && <AppErrorState error={query.error} onRetry={() => query.refetch()} />}
      {query.data && <AvailabilityForm key={query.data.revision} data={query.data} reload={() => query.refetch()} />}
    </div>
  );
}
