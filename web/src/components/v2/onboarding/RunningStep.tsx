"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button, Chip, ChipGroup, Icon, Segmented } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { useSaveAthleteProfile } from "@/lib/queries";
import type { AthleteExperience, AthleteInjury } from "@/lib/types";
import { OnboardingFrame, stepLabel } from "./OnboardingFrame";
import { athleteBody, useOnboarding } from "./onboardingStore";
import s from "./onboarding.module.css";

const EXPERIENCE: readonly { value: AthleteExperience; label: string }[] = [
  { value: "iniziato", label: "Ho appena iniziato" },
  { value: "1_3_anni", label: "1–3 anni" },
  { value: "3_piu", label: "Più di 3 anni" },
];

const RUNS = [
  { value: "2", label: "1–2" },
  { value: "3", label: "3" },
  { value: "4", label: "4" },
  { value: "5", label: "5+" },
] as const;

const INJURIES: readonly { value: AthleteInjury; label: string }[] = [
  { value: "ginocchio", label: "Ginocchio" },
  { value: "caviglia_achille", label: "Caviglia o Achille" },
  { value: "polpaccio", label: "Polpaccio" },
  { value: "anca_schiena", label: "Anca o schiena" },
  { value: "piede", label: "Piede" },
];

/** Usual training days for a weekly frequency: the livello step starts from these. */
const DAYS_FOR_RUNS: Record<number, number[]> = { 2: [2, 6], 3: [1, 3, 6], 4: [1, 3, 5, 6], 5: [0, 1, 3, 5, 6] };

/** Mock-up `come_corri` (Passo 2 di 5): three questions, taps only. "Avanti" saves the
 * answers of steps 1 and 2 (PUT /profile/athlete). */
export function RunningStep() {
  const router = useRouter();
  const a = useOnboarding();
  const save = useSaveAthleteProfile();
  const { reach } = a;
  useEffect(() => reach("come-corri"), [reach]);

  const runs = String(Math.min(5, Math.max(2, a.runsPerWeek ?? 3)));

  const next = async () => {
    try {
      await save.mutateAsync(athleteBody(a));
      a.reach("orologio");
      router.push("/onboarding/orologio");
    } catch {
      /* shown below */
    }
  };

  const error = save.isError ? (save.error instanceof ApiError ? save.error.message : "Non sono riuscito a salvare. Riprova.") : null;

  return (
    <OnboardingFrame
      track="onboarding.come-corri"
      sub={stepLabel(2)}
      back="/onboarding/su-di-te"
      title="Come corri?"
      foot={
        <>
          {error && (
            <p className={s.formError} role="alert">
              <Icon name="alert" size={16} />
              {error}
            </p>
          )}
          <Button data-track="onboarding.come-corri.next" busy={save.isPending} busyLabel="Salvo…" onClick={next}>
            Avanti
          </Button>
        </>
      }
    >
      <h2 className={`t-lbl ${s.label}`}>Da quanto corri</h2>
      <ChipGroup label="Da quanto corri" options={EXPERIENCE} value={a.experience} onChange={(v) => a.set({ experience: v })} track="onboarding.come-corri.experience" />

      <h2 className={`t-lbl ${s.label}`}>Quante volte a settimana</h2>
      <Segmented
        label="Quante volte a settimana"
        options={RUNS}
        value={runs}
        onChange={(v) => {
          const n = Number(v);
          a.set({ runsPerWeek: n, days: DAYS_FOR_RUNS[n] ?? a.days });
        }}
        track="onboarding.come-corri.runs"
      />

      <h2 className={`t-lbl ${s.label}`}>Infortuni negli ultimi 6 mesi</h2>
      <div role="group" aria-label="Infortuni negli ultimi 6 mesi" className="ui-chips">
        <Chip selected={a.injuries.length === 0} onClick={() => a.set({ injuries: [] })} data-track="onboarding.come-corri.injury.nessuno">
          Nessuno
        </Chip>
        {INJURIES.map((o) => (
          <Chip
            key={o.value}
            selected={a.injuries.includes(o.value)}
            onClick={() => a.set({ injuries: a.injuries.includes(o.value) ? a.injuries.filter((x) => x !== o.value) : [...a.injuries, o.value] })}
            data-track={`onboarding.come-corri.injury.${o.value}`}
          >
            {o.label}
          </Chip>
        ))}
      </div>
    </OnboardingFrame>
  );
}
