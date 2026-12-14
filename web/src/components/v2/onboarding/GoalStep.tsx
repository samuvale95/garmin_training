"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ChipGroup, Field } from "@/components/v2";
import { parseGoalTargetTime } from "@/lib/goalTargetTime";
import { toDateKey } from "@/lib/sessionVisuals";
import { OnboardingFrame, stepLabel } from "./OnboardingFrame";
import { GOAL_KINDS, useOnboarding } from "./onboardingStore";
import s from "./onboarding.module.css";

/** Mock-up `obiettivo` (Passo 4 di 5): race, date, optional target time; skippable.
 * Nothing is sent here: the goal is created (POST /goals, the same body as
 * TrainingGoalForm) when the plan is generated, so going back and forth never leaves
 * duplicates behind. */
export function GoalStep() {
  const router = useRouter();
  const a = useOnboarding();
  const { reach } = a;
  const [touched, setTouched] = useState(false);
  useEffect(() => reach("obiettivo"), [reach]);

  const race = a.goalKind !== null && a.goalKind !== "forma";
  const today = toDateKey(new Date());
  const errors = {
    date: race && touched && (!a.raceDate ? "Serve la data della gara" : a.raceDate <= today ? "La gara deve essere nel futuro" : undefined),
    time: race && touched && a.targetTime.trim() && parseGoalTargetTime(a.targetTime) == null ? "Scrivi il tempo come 1:38:00 o 45:00" : undefined,
  };

  const next = () => {
    setTouched(true);
    if (race && (!a.raceDate || a.raceDate <= today || (a.targetTime.trim() && parseGoalTargetTime(a.targetTime) == null))) return;
    a.reach("livello");
    router.push("/onboarding/livello");
  };
  const skip = () => {
    a.set({ goalKind: null });
    a.reach("livello");
    router.push("/onboarding/livello");
  };

  return (
    <OnboardingFrame
      track="onboarding.obiettivo"
      sub={stepLabel(4)}
      back="/onboarding/strava"
      action={
        <button type="button" className={s.skip} data-track="onboarding.obiettivo.skip" onClick={skip}>
          Salta
        </button>
      }
      title="Per cosa corri?"
      foot={
        <Button data-track="onboarding.obiettivo.next" onClick={next} disabled={a.goalKind === null} disabledReason="nessun_obiettivo">
          Avanti
        </Button>
      }
    >
      <ChipGroup
        className={s.mt16}
        label="Per cosa corri?"
        options={GOAL_KINDS.map((g) => ({ value: g.value, label: g.label }))}
        value={a.goalKind}
        onChange={(v) => a.set({ goalKind: v })}
        track="onboarding.obiettivo.kind"
      />
      {race && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            next();
          }}
        >
          <Field label="Che gara è" placeholder="Mezza di Milano" autoComplete="off" value={a.raceName} onChange={(e) => a.set({ raceName: e.target.value })} enterKeyHint="next" />
          <Field label="Data" type="date" min={today} value={a.raceDate} onChange={(e) => a.set({ raceDate: e.target.value })} error={errors.date || null} />
          <Field label="Tempo obiettivo (facoltativo)" inputMode="numeric" placeholder="h:mm:ss" autoComplete="off" value={a.targetTime} onChange={(e) => a.set({ targetTime: e.target.value.replace(/[^\d:]/g, "") })} error={errors.time || null} enterKeyHint="done" />
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
      )}
    </OnboardingFrame>
  );
}
