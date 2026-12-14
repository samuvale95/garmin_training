"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Card, ChipGroup, Field, Row, ScreenHeader, useToast } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { confirm as hapticConfirm, warn as hapticWarn } from "@/lib/haptics";
import { useAthleteProfile, useBodyToday, useSaveAthleteProfile, useZoneRecalibration } from "@/lib/queries";
import type { AthleteData, AthleteSex } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { LoadError, LoadingCards } from "./parts";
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
      {profile.isPending ? (
        <LoadingCards count={2} height={110} />
      ) : profile.isError ? (
        <LoadError title="Non riesco a leggere i tuoi dati" onRetry={() => profile.refetch()} track="data" />
      ) : (
        <DatiForm key={profile.data.athlete?.updated_at ?? "nuovo"} athlete={profile.data.athlete} />
      )}
    </div>
  );
}

function toField(value: number | null | undefined): string {
  return value == null ? "" : String(value).replace(".", ",");
}

function parseNumber(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed.replace(",", "."));
  return Number.isFinite(n) ? n : "invalid";
}

function DatiForm({ athlete }: { athlete: AthleteData | null }) {
  const router = useRouter();
  const toast = useToast();
  const save = useSaveAthleteProfile();
  const body = useBodyToday();
  const zones = useZoneRecalibration();
  const [birthYear, setBirthYear] = useState(toField(athlete?.birth_year));
  const [height, setHeight] = useState(toField(athlete?.height_cm));
  const [weight, setWeight] = useState(toField(athlete?.weight_kg));
  const [sex, setSex] = useState<AthleteSex | null>(athlete?.sex ?? null);
  const [errors, setErrors] = useState<{ birth?: string; height?: string; weight?: string; form?: string }>({});

  const thisYear = new Date().getFullYear();
  const resting = body.data?.resting_heart_rate ?? null;
  const lthr = zones.data?.estimated_lthr ?? zones.data?.current_lthr ?? null;

  function validate() {
    const next: typeof errors = {};
    const b = parseNumber(birthYear);
    const h = parseNumber(height);
    const w = parseNumber(weight);
    if (b === "invalid" || (b !== null && (!Number.isInteger(b) || b < 1920 || b > thisYear - 10))) next.birth = `Un anno tra 1920 e ${thisYear - 10}`;
    if (h === "invalid" || (h !== null && (h < 100 || h > 250))) next.height = "Tra 100 e 250 cm";
    if (w === "invalid" || (w !== null && (w < 25 || w > 300))) next.weight = "Tra 25 e 300 kg";
    return { next, b, h, w };
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { next, b, h, w } = validate();
    setErrors(next);
    if (Object.keys(next).length > 0) {
      hapticWarn(e.currentTarget);
      return;
    }
    const button = e.currentTarget.querySelector("button[type=submit]");
    save.mutate(
      {
        // PUT replaces the whole record: carry over the onboarding answers this screen does not show.
        experience: athlete?.experience ?? null,
        runs_per_week: athlete?.runs_per_week ?? null,
        injuries: athlete?.injuries ?? [],
        birth_year: b as number | null,
        height_cm: h as number | null,
        weight_kg: w as number | null,
        sex,
      },
      {
        onSuccess: () => {
          hapticConfirm(button);
          toast.show("Dati salvati.");
          router.push("/profile");
        },
        onError: (error) => {
          setErrors({ form: error instanceof ApiError && error.status === 422 ? error.message : "Non sono riuscito a salvare. Riprova." });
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
      </div>

      <Card variant="flat">
        <Row icon="scale" label="Peso per il cibo" sub="Dall'orologio o scritto a mano" href="/settings/body" data-track="data.weight" />
      </Card>

      {errors.form && (
        <p className={`${s.alert} ${s.alertPad}`} role="alert">
          {errors.form}
        </p>
      )}
      <div className={s.saveBar}>
        <Button type="submit" busy={save.isPending} busyLabel="Salvo…" data-track="data.save">
          Salva
        </Button>
      </div>
    </form>
  );
}
