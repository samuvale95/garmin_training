"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ChipGroup, Field } from "@/components/v2";
import { useAthleteProfile } from "@/lib/queries";
import type { AthleteSex } from "@/lib/types";
import { OnboardingFrame, stepLabel } from "./OnboardingFrame";
import { aboutErrors, aboutFields, useOnboarding } from "./onboardingStore";
import s from "./onboarding.module.css";

const SEX: readonly { value: AthleteSex; label: string }[] = [
  { value: "uomo", label: "Uomo" },
  { value: "donna", label: "Donna" },
  { value: "non_dico", label: "Non lo dico" },
];

/** Mock-up `su_di_te` (Passo 1 di 5): three numbers and an optional choice. Nothing is
 * sent yet: the answers are saved together with "Come corri" in one PUT. */
export function AboutStep({ seed = true }: { seed?: boolean }) {
  const router = useRouter();
  const a = useOnboarding();
  const profile = useAthleteProfile();
  const [touched, setTouched] = useState(false);
  const { reach } = a;
  const fields = aboutFields(a, seed ? profile.data?.athlete : undefined);
  useEffect(() => reach("su-di-te"), [reach]);

  const errors = touched ? aboutErrors(a) : {};
  const next = () => {
    setTouched(true);
    if (Object.keys(aboutErrors(a)).length) return;
    a.reach("come-corri");
    router.push("/onboarding/come-corri");
  };

  return (
    <OnboardingFrame
      track="onboarding.su-di-te"
      sub={stepLabel(1)}
      back="/onboarding"
      title="Su di te"
      lead="Tre numeri per calcolare zone e cibo. Li cambi quando vuoi."
      foot={
        <Button data-track="onboarding.su-di-te.next" onClick={next}>
          Avanti
        </Button>
      }
    >
      <form
        className={s.nums3}
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
      >
        <Field label="Nato nel" inputMode="numeric" autoComplete="bday-year" placeholder="aaaa" maxLength={4} value={fields.birthYear} onChange={(e) => a.set({ birthYear: e.target.value.replace(/\D/g, "") })} error={errors.birthYear} enterKeyHint="next" />
        <Field label="Altezza, cm" inputMode="numeric" placeholder="cm" maxLength={3} value={fields.height} onChange={(e) => a.set({ height: e.target.value.replace(/\D/g, "") })} error={errors.height} enterKeyHint="next" />
        <Field label="Peso, kg" inputMode="decimal" placeholder="kg" maxLength={5} value={fields.weight} onChange={(e) => a.set({ weight: e.target.value.replace(/[^\d.,]/g, "") })} error={errors.weight} enterKeyHint="done" />
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
      <h2 className={`t-lbl ${s.label}`}>Sesso (facoltativo)</h2>
      <ChipGroup label="Sesso (facoltativo)" options={SEX} value={fields.sex} onChange={(v) => a.set({ sex: fields.sex === v ? null : v })} track="onboarding.su-di-te.sex" />
    </OnboardingFrame>
  );
}
