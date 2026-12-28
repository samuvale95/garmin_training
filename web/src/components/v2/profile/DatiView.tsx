"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Card, ChipGroup, Field, Row, ScreenHeader, useToast } from "@/components/v2";
import { AppErrorState } from "@/components/v2/global-states";
import { ErrorNotice } from "@/components/ErrorNotice";
import { PlanningProfileFields } from "@/components/v2/PlanningProfileFields";
import { describeError } from "@/lib/errorText";
import { confirm as hapticConfirm, warn as hapticWarn } from "@/lib/haptics";
import { useAthleteProfile, useBodyToday, useSaveAthleteProfile, useZoneRecalibration } from "@/lib/queries";
import type { AthleteData, AthleteSex } from "@/lib/types";
import { useStoredForm } from "@/lib/storedForm";
import { useScreenReady } from "@/lib/useScreenReady";
import { personalDataPayload, planningFields, type PlanningErrors } from "@/lib/planningProfile";
import { useTodayKey } from "@/lib/today";
import { LoadingCards } from "./parts";
import s from "./profile.module.css";

const SEX_OPTIONS: { value: AthleteSex; label: string }[] = [
  { value: "uomo", label: "Uomo" },
  { value: "donna", label: "Donna" },
  { value: "non_dico", label: "Non lo dico" },
];

/** Dati personali (mock-up `dati`): what the calculations need. Year of birth, height,
 * weight and sex are saved in `/profile/athlete`; the heart-rate figures come from the
 * watch and the zones, and are shown read-only (no endpoint stores them). */
export function DatiView() {
  const profile = useAthleteProfile();
  useScreenReady(!profile.isPending);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Dati personali" back="/profile" />
      {profile.isPending && <LoadingCards count={2} height={110} />}
      {profile.isError && (profile.data
        ? <ErrorNotice advice={describeError(profile.error, "Non riesco a leggere i tuoi dati.")} />
        : <AppErrorState title="Non riesco a leggere i tuoi dati" error={profile.error} onRetry={() => profile.refetch()} />)}
      {profile.data && <DatiForm key={profile.data.athlete?.updated_at ?? "nuovo"} athlete={profile.data.athlete} />}
    </div>
  );
}

function toField(value: number | null | undefined): string {
  return value == null ? "" : String(value).replace(".", ",");
}

function DatiForm({ athlete }: { athlete: AthleteData | null }) {
  const router = useRouter();
  const toast = useToast();
  const save = useSaveAthleteProfile();
  const body = useBodyToday();
  const zones = useZoneRecalibration();
  const form = useStoredForm("dati", {
    birthYear: toField(athlete?.birth_year),
    height: toField(athlete?.height_cm),
    weight: toField(athlete?.weight_kg),
    sex: athlete?.sex ?? (null as AthleteSex | null),
    ...planningFields(athlete),
  });
  const { birthYear, height, weight, sex } = form.value;
  const setBirthYear = (next: string) => form.set("birthYear", next);
  const setHeight = (next: string) => form.set("height", next);
  const setWeight = (next: string) => form.set("weight", next);
  const setSex = (next: AthleteSex | null) => form.set("sex", next);
  const [errors, setErrors] = useState<{ birth?: string; height?: string; weight?: string }>({});
  const [planningErrors, setPlanningErrors] = useState<PlanningErrors>();
  const today = useTodayKey();

  const thisYear = new Date().getFullYear();
  const resting = body.data?.resting_heart_rate ?? null;
  const lthr = zones.data?.estimated_lthr ?? zones.data?.current_lthr ?? null;

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const payload = personalDataPayload(form.value, athlete, today, thisYear);
    setErrors(payload.errors);
    setPlanningErrors(payload.planningErrors);
    save.reset();
    if (!payload.data) {
      hapticWarn(e.currentTarget);
      return;
    }
    const button = e.currentTarget.querySelector("button[type=submit]");
    save.mutate(
      payload.data,
      {
        onSuccess: () => {
          hapticConfirm(button);
          toast.show("Dati salvati.");
          router.push("/profile");
        },
      },
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <div className={s.form}>
        <div className={s.nums3}>
          <Field label="Nato nel" inputMode="numeric" autoComplete="bday-year" placeholder="aaaa" value={birthYear} onChange={(e) => setBirthYear(e.target.value)} error={errors.birth} />
          <Field label="Altezza, cm" inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value)} error={errors.height} />
          <Field label="Peso, kg" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} error={errors.weight} />
        </div>

        <h2 className={`t-lbl ${s.formLbl}`}>Sesso (facoltativo)</h2>
        <ChipGroup label="Sesso" options={SEX_OPTIONS} value={sex} onChange={(v) => setSex(v === sex ? null : v)} track="data.sex" />

        <div className={s.nums2}>
          <dl className={s.readout}>
            <dt>Battito a riposo</dt>
            <dd>
              {resting ?? "—"}
              {resting != null && <small>bpm</small>}
            </dd>
          </dl>
          <dl className={s.readout}>
            <dt>Battito di soglia</dt>
            <dd>
              {lthr ?? "—"}
              {lthr != null && <small>bpm</small>}
            </dd>
          </dl>
        </div>
        <p className={s.note}>
          Il battito a riposo arriva dall&apos;orologio ogni mattina. La soglia la stimo dalle tue corse più dure e da lì calcolo le zone.
        </p>
        <PlanningProfileFields value={form.value} onChange={form.set} today={today}
          errors={planningErrors} disabled={save.isPending} headingClassName={s.formLbl} />
      </div>

      <Card variant="flat">
        <Row icon="scale" label="Peso per il cibo" sub="Dall'orologio o scritto a mano" href="/settings/body" data-track="data.weight" />
      </Card>

      {save.isError && <ErrorNotice advice={describeError(save.error, "Non sono riuscito a salvare. Riprova.")} className={`${s.alert} ${s.alertPad}`} />}
      <div className={s.saveBar}>
        <Button type="submit" busy={save.isPending} busyLabel="Salvo…" data-track="data.save">
          Salva
        </Button>
      </div>
    </form>
  );
}
