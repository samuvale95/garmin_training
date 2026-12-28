"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Chip, ChipGroup, Icon, Segmented } from "@/components/v2";
import { PlanningProfileFields } from "@/components/v2/PlanningProfileFields";
import { RecentRunChoice } from "@/components/v2/RecentRunChoice";
import { ApiError } from "@/lib/apiClient";
import type { PlanningErrors, RecentConflict } from "@/lib/planningProfile";
import { useAthleteProfile, useSaveAthleteProfile } from "@/lib/queries";
import { useTodayKey } from "@/lib/today";
import type { AthleteExperience, AthleteInjury } from "@/lib/types";
import { OnboardingFrame, stepLabel } from "./OnboardingFrame";
import { runningFields, runningPlanningFields, saveRunningAnswers, useOnboarding } from "./onboardingStore";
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

/** Mock-up `come_corri` (Passo 2 di 5). "Avanti" saves the
 * answers of steps 1 and 2 (PUT /profile/athlete). */
export function RunningStep() {
  const router = useRouter();
  const a = useOnboarding();
  const profile = useAthleteProfile();
  const save = useSaveAthleteProfile();
  const today = useTodayKey();
  const [planningErrors, setPlanningErrors] = useState<PlanningErrors>();
  const [submitting, setSubmitting] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [conflict, setConflict] = useState<RecentConflict>();
  const errorRef = useRef<HTMLParagraphElement>(null);
  // `busy` blocks the button only once React has rendered it: a double tap can beat that.
  const inFlight = useRef(false);
  const { reach } = a;
  useEffect(() => reach("come-corri"), [reach]);

  const running = runningFields(a, profile.data?.athlete);
  const runs = String(Math.min(5, Math.max(2, running.runsPerWeek ?? 3)));
  const fields = runningPlanningFields(a, profile.data?.athlete);

  const next = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    save.reset();
    try {
      const result = await saveRunningAnswers(
        async () => {
          const current = await profile.refetch();
          return current.isSuccess ? current.data.athlete : undefined;
        },
        save.mutateAsync,
        today,
      );
      setPlanningErrors(result.errors);
      setConflict(result.conflict);
      if (!result.saved) return;
      a.reach("orologio");
      router.push("/onboarding/orologio");
    } catch {
      /* shown below */
    } finally {
      inFlight.current = false;
      setSubmitting(false);
      setAttempts((n) => n + 1);
    }
  };

  // While submitting a refused attempt is being retried; the question about the recent run
  // says by itself why nothing was saved.
  const error = submitting || conflict ? null : save.isError ? (save.error instanceof ApiError ? save.error.message : "Non sono riuscito a salvare. Riprova.") : profile.isError ? "Non sono riuscito a caricare il profilo. Riprova." : null;
  // The message sits under the fold of a long form: after "Avanti" bring it into view.
  useEffect(() => {
    if (attempts) errorRef.current?.scrollIntoView({ block: "center" });
  }, [attempts, error]);
  const question = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (conflict) question.current?.scrollIntoView({ block: "center" });
  }, [conflict]);

  return (
    <OnboardingFrame
      track="onboarding.come-corri"
      sub={stepLabel(2)}
      back="/onboarding/su-di-te"
      title="Come corri?"
      foot={
        <>
          {error && (
            <p ref={errorRef} className={s.formError} role="alert">
              <Icon name="alert" size={16} />
              {error}
            </p>
          )}
          {conflict && !submitting ? (
            <div ref={question}>
              <RecentRunChoice
                conflict={conflict}
                track="onboarding.come-corri"
                onKeep={(keep) => {
                  setConflict(undefined);
                  if (a.keepRecent(keep, conflict)) void next();
                  else setPlanningErrors({ recentDuration: "La corsa è stata cambiata in un’altra scheda: controllala e premi Avanti." });
                }}
              />
            </div>
          ) : (
            <Button data-track="onboarding.come-corri.next" busy={submitting} busyLabel="Salvo…" onClick={next}>
              Avanti
            </Button>
          )}
        </>
      }
    >
      <h2 className={`t-lbl ${s.label}`}>Da quanto corri</h2>
      <ChipGroup
        label="Da quanto corri"
        options={submitting ? EXPERIENCE.map((option) => ({ ...option, disabled: true })) : EXPERIENCE}
        value={running.experience}
        onChange={(v) => a.set({ experience: v })}
        track="onboarding.come-corri.experience"
      />

      <h2 className={`t-lbl ${s.label}`}>Quante volte a settimana</h2>
      <Segmented
        label="Quante volte a settimana"
        options={RUNS}
        value={runs}
        onChange={(v) => {
          if (submitting) return;
          const n = Number(v);
          a.set({ runsPerWeek: n, days: DAYS_FOR_RUNS[n] ?? a.days });
        }}
        track="onboarding.come-corri.runs"
      />

      <h2 className={`t-lbl ${s.label}`}>Infortuni negli ultimi 6 mesi</h2>
      <div role="group" aria-label="Infortuni negli ultimi 6 mesi" className="ui-chips">
        <Chip disabled={submitting} disabledReason="in_caricamento" selected={running.injuries.length === 0} onClick={() => a.set({ injuries: [] })} data-track="onboarding.come-corri.injury.nessuno">
          Nessuno
        </Chip>
        {INJURIES.map((o) => (
          <Chip
            key={o.value}
            disabled={submitting}
            disabledReason="in_caricamento"
            selected={running.injuries.includes(o.value)}
            onClick={() => a.set({ injuries: running.injuries.includes(o.value) ? running.injuries.filter((x) => x !== o.value) : [...running.injuries, o.value] })}
            data-track={`onboarding.come-corri.injury.${o.value}`}
          >
            {o.label}
          </Chip>
        ))}
      </div>
      <PlanningProfileFields value={fields} today={today} errors={planningErrors} headingClassName={s.label}
        disabled={submitting}
        onChange={(field, value) => {
          setConflict(undefined);
          const errors = a.setPlanning(field, value, profile.data?.athlete);
          if (errors) setPlanningErrors(errors);
        }} />
      {profile.isError && (
        <Button type="button" variant="ghost" data-track="onboarding.come-corri.retry-profile" busy={profile.isFetching} onClick={() => void profile.refetch()}>
          Riprova a caricare la corsa recente
        </Button>
      )}
    </OnboardingFrame>
  );
}
