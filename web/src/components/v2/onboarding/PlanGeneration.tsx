"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, Stage } from "@/components/v2";
import { ApiError, apiGet, apiPost, apiPut, isQuotaError } from "@/lib/apiClient";
import { parseGoalTargetTime } from "@/lib/goalTargetTime";
import { useProgramDraft, type ProgramConstraints, type ProgramDraft, type TrainingGoal } from "@/lib/programDrafts";
import { shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import { DAY_NAMES, GOAL_KINDS, goalKey, useOnboarding, type OnboardingAnswers } from "./onboardingStore";
import s from "./onboarding.module.css";

/** The real phases of the job, in the order they happen: our own two writes, the
 * server's generation (one background job, polled), then the rules check. */
export const GENERATION_STEPS = ["Salvo obiettivo e giorni", "Disegno fasi e sedute dentro i tuoi giorni", "Controllo le regole di sicurezza"] as const;

export interface GenerationStageViewProps {
  step: number;
  done: boolean;
  onOpen: () => void;
  inline?: boolean;
}

/** Mock-up `generazione`: the Stage with the walk rig. The generator reports no
 * percentage, so none is shown (D5). */
export function GenerationStageView({ step, done, onOpen, inline }: GenerationStageViewProps) {
  return (
    <Stage
      inline={inline}
      kicker="Piano su misura"
      steps={GENERATION_STEPS}
      step={step}
      progress={null}
      rig="walk"
      done={done}
      title={["Disegno", "il tuo", "piano"]}
      tag="Di solito meno di un minuto."
      action={
        done ? (
          <button type="button" className={s.stageLink} data-track="onboarding.generazione.open" onClick={onOpen}>
            Vedi il piano
          </button>
        ) : undefined
      }
    />
  );
}

function goalBody(a: OnboardingAnswers) {
  const kind = GOAL_KINDS.find((g) => g.value === a.goalKind);
  if (!kind) return null;
  const base = {
    sports: ["running"],
    priority: "primary",
    review_interval_days: 28,
    description: null,
    baseline: null,
    success_criterion: null,
    elevation_gain_m: null,
  };
  if (kind.km == null) {
    return { ...base, type: "fitness", name: "Stare in forma", deadline: null, review_date: null, race_date: null, distance_km: null, target_time_seconds: null };
  }
  return {
    ...base,
    type: "race",
    name: a.raceName.trim() || kind.label,
    deadline: null,
    review_date: null,
    race_date: a.raceDate,
    distance_km: kind.km,
    target_time_seconds: a.targetTime.trim() ? parseGoalTargetTime(a.targetTime) : null,
  };
}

/** The livello answers the constraints cannot hold (long-run day, weekday-only time cap)
 * travel as the draft's preferences text, which the generator reads. */
function preferences(a: OnboardingAnswers): string {
  const long = `Il lungo ${a.longDay === 5 ? "il sabato" : "la domenica"}.`;
  const time = a.weekdayTime === "75" ? "Nei giorni feriali ho 75 minuti o più." : `Nei giorni feriali ho al massimo ${a.weekdayTime} minuti.`;
  return `${long} ${time} Giorni disponibili: ${a.days.map((d) => DAY_NAMES[d].toLowerCase()).join(", ")}.`;
}

const generated = (d: ProgramDraft) => d.status === "draft" && d.sessions.length > 0;

type Phase = { kind: "running"; step: number } | { kind: "done" } | { kind: "error"; message: string; quota: boolean };

/** Runs the first plan: POST /goals (if a goal was given), PUT /plan/constraints, POST
 * /plan/drafts + /generate (one AI credit), polls the draft, then /validate. Every
 * object created is remembered in the onboarding store, so a reload resumes the same
 * draft instead of spending a second credit. */
export function PlanGeneration({ onReady }: { onReady: () => void }) {
  const client = useQueryClient();
  const remember = useOnboarding((st) => st.remember);
  const draftId = useOnboarding((st) => st.draftId);
  const [phase, setPhase] = useState<Phase>({ kind: "running", step: 0 });
  const started = useRef(false);
  const validating = useRef(false);
  const draft = useProgramDraft(draftId ?? "");

  const fail = useCallback((err: unknown) => {
    if (isQuotaError(err)) {
      const when = new Date(err.resetsAt).toLocaleDateString("it-IT", { day: "numeric", month: "long" });
      setPhase({ kind: "error", quota: true, message: `Il piano su misura di questo mese è già stato usato. Torna disponibile il ${when}.` });
      return;
    }
    setPhase({ kind: "error", quota: false, message: err instanceof ApiError ? err.message : "Non sono riuscito a creare il piano." });
  }, []);

  // The rules check, as a mutation: its result lands in callbacks, never in an effect.
  const check = useMutation({
    mutationFn: (d: ProgramDraft) => apiPost<ProgramDraft>(`/plan/drafts/${d.id}/validate`, { expected_revision: d.revision }),
    onSuccess: (checked) => {
      client.setQueryData(["plan-draft", checked.id], checked);
      setPhase({ kind: "done" });
    },
    onError: (err) => {
      validating.current = false;
      fail(err);
    },
  });
  const { mutate: checkMutate } = check;
  const validate = useCallback(
    (d: ProgramDraft) => {
      if (validating.current) return;
      validating.current = true;
      checkMutate(d);
    },
    [checkMutate]
  );

  const run = useCallback(async () => {
    const a = useOnboarding.getState();
    setPhase({ kind: "running", step: 0 });
    validating.current = false;
    try {
      // Resume: the draft of a previous attempt.
      if (a.draftId) {
        const existing = await apiGet<ProgramDraft>(`/plan/drafts/${a.draftId}`).catch(() => null);
        if (existing && existing.status !== "failed" && (existing.goal_id ?? null) === (goalKey(a) === a.goalKey ? a.goalId : null)) {
          client.setQueryData(["plan-draft", existing.id], existing);
          if (existing.status === "active") return onReady();
          if (generated(existing)) {
            if (existing.validation) return setPhase({ kind: "done" });
            return validate(existing);
          }
          if (existing.status === "generating") return setPhase({ kind: "running", step: 1 });
          setPhase({ kind: "running", step: 1 });
          const again = await apiPost<ProgramDraft>(`/plan/drafts/${existing.id}/generate`, { expected_revision: existing.revision });
          client.setQueryData(["plan-draft", existing.id], again);
          return;
        }
      }

      // 1. goal + availability
      let goalId: string | null = null;
      const key = goalKey(a);
      const body = goalBody(a);
      if (key && body) {
        if (a.goalId && a.goalKey === key) goalId = a.goalId;
        else {
          const goal = await apiPost<TrainingGoal>("/goals", body);
          goalId = goal.id;
          remember({ goalId: goal.id, goalKey: key });
        }
      }
      const current = await apiGet<ProgramConstraints>("/plan/constraints");
      await apiPut<ProgramConstraints>("/plan/constraints", {
        expected_revision: current.revision,
        available_days: [...a.days].sort((x, y) => x - y),
        max_daily_minutes: null,
        max_sessions_per_day: current.max_sessions_per_day ?? 1,
      });
      client.invalidateQueries({ queryKey: ["plan-constraints"] });
      client.invalidateQueries({ queryKey: ["training-goals"] });

      // 2. draft + generation (background job on the server)
      setPhase({ kind: "running", step: 1 });
      const name = body?.name && body.type === "race" ? body.name : "Il mio piano";
      const created = await apiPost<ProgramDraft>("/plan/drafts", {
        name,
        source: "ai",
        mode: "new",
        goal_id: goalId,
        inputs: { sports: ["running"], user_prompt: preferences(a), start_date: shiftDateKey(toDateKey(new Date()), 1) },
      });
      remember({ draftId: created.id });
      const generating = await apiPost<ProgramDraft>(`/plan/drafts/${created.id}/generate`, { expected_revision: created.revision });
      client.setQueryData(["plan-draft", created.id], generating);
    } catch (err) {
      fail(err);
    }
  }, [client, fail, onReady, remember, validate]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
  }, [run]);

  // 3. follow the job: useProgramDraft polls every 1.5 s while it is "generating".
  const d = draft.data;
  useEffect(() => {
    if (!d || phase.kind !== "running" || phase.step !== 1) return;
    if (generated(d)) validate(d);
  }, [d, phase, validate]);

  useEffect(() => {
    if (phase.kind !== "done") return;
    const t = window.setTimeout(onReady, 1_800);
    return () => window.clearTimeout(t);
  }, [phase, onReady]);

  const jobFailed = phase.kind === "running" && phase.step === 1 && d?.status === "failed";
  const failure: Extract<Phase, { kind: "error" }> | null =
    phase.kind === "error"
      ? phase
      : jobFailed
        ? { kind: "error", quota: false, message: (typeof d?.error === "string" ? d.error : d?.error?.message) || "La generazione non è riuscita." }
        : null;

  if (failure) {
    return (
      <div className={s.screen} style={{ justifyContent: "center" }}>
        <ErrorState
          art="errore"
          title="Il piano non è pronto"
          body={failure.message}
          actions={
            <>
              {!failure.quota && (
                <Button data-track="onboarding.generazione.retry" onClick={() => void run()}>
                  Riprova
                </Button>
              )}
              <Button variant="ghost" href="/onboarding/livello" data-track="onboarding.generazione.back">
                Torna alle risposte
              </Button>
            </>
          }
        />
      </div>
    );
  }

  // Generation finished → the rules check is running (validate() is in flight).
  const step = phase.kind === "running" ? (phase.step === 1 && d && generated(d) ? 2 : phase.step) : 2;
  return <GenerationStageView step={step} done={phase.kind === "done"} onOpen={onReady} />;
}
