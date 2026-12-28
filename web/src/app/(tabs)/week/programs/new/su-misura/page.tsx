"use client";

import { Suspense, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { GenerationStage, GoalStep, PrefStep, SummaryStep, TimeStep, type Prediction } from "@/components/v2/piano/CreateScreens";
import { defaultCreateState, goalName, GOALS, isRace, parseRaceTime, preferencesPrompt, racePhases, type CreateState } from "@/components/v2/piano/createPlan";
import { planCredit } from "@/components/v2/piano/credit";
import { dayMonth } from "@/components/v2/piano/sessionInfo";
import { apiGet, apiPatch, apiPost, isQuotaError } from "@/lib/apiClient";
import { wizardTimes } from "@/lib/availability";
import { useAthleteLevel, useCredits, useGoalPrediction } from "@/lib/queries";
import { useDeleteProgramDraft, useDraftMutation, useProgramConstraints, useSaveProgramConstraints, type ProgramDraft, type TrainingGoal } from "@/lib/programDrafts";
import { shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import { useMounted } from "@/lib/hydration";
import { useScreenReady } from "@/lib/useScreenReady";
import { currentDayKey } from "@/lib/today";
import { ensureDraft, ensureGoal, readAttempt, writeAttempt, type AttemptApi } from "@/lib/suMisuraAttempt";

const STORAGE = "passo-su-misura";
const GROWTH = [5, 7, 10]; // plan_skeleton.BUILD_GROWTH per level

function load(): CreateState | null {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE) ?? "null") as CreateState | null;
  } catch {
    return null;
  }
}

function CreateFlow() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const step = Math.min(4, Math.max(1, Number(params.get("passo") ?? 1) || 1));
  const [restored] = useState(load);
  const [state, setState] = useState<CreateState>(() => restored ?? defaultCreateState());
  const constraints = useProgramConstraints();
  const saveConstraints = useSaveProgramConstraints();
  const createDraft = useDraftMutation("create");
  const generate = useDraftMutation("generate");
  const deleteDraft = useDeleteProgramDraft();
  const credits = useCredits();
  const level = useAthleteLevel();
  const [phase, setPhase] = useState<"form" | "saving">("form");
  const [error, setError] = useState<string | null>(null);
  const [quotaResets, setQuotaResets] = useState<string | null>(null);
  const [prefilled, setPrefilled] = useState(!!restored);

  useScreenReady(true);

  // First visit: start from the availability already saved.
  if (!prefilled && constraints.data) {
    setPrefilled(true);
    if (constraints.data.available_days?.length) setState((st) => ({ ...st, days: constraints.data!.available_days! }));
  }

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE, JSON.stringify(state));
    } catch {
      /* the form still works, it just won't survive a reload */
    }
  }, [state]);

  const set = (patch: Partial<CreateState>) => setState((st) => ({ ...st, ...patch }));
  const go = (n: number) => router.push(`/week/programs/new/su-misura?passo=${n}`);
  const back = () => (step === 1 ? router.push("/week/programs/new") : router.back());

  const race = isRace(state.goal);
  const km = GOALS.find((g) => g.value === state.goal)?.km ?? null;
  const targetSeconds = state.target === "preciso" ? parseRaceTime(state.time) : null;
  const timeError = state.target === "preciso" && !targetSeconds ? "Scrivi il tempo come 44:59 o 1:45:00." : null;
  const predictionGoal = race && km && state.date ? { race_date: state.date, distance_km: km, name: goalName(state), target_time_seconds: targetSeconds } : null;
  const prediction = useGoalPrediction([], predictionGoal, step === 1 && !!predictionGoal);
  const pd = prediction.data;
  const { phases, weeks } = race && state.date ? racePhases(state.date) : { phases: [], weeks: 0 };
  const predictionView: Prediction | null =
    pd && pd.predicted_time_formatted
      ? {
          now: pd.predicted_time_formatted,
          weeks,
          verdict: pd.band_label ?? null,
          tone: pd.band === "avanti" || pd.band === "in_linea" ? "ok" : pd.band ? "warn" : null,
        }
      : null;

  const lvl = level.data?.effective_level;
  const growthPct = lvl ? GROWTH[Math.min(3, Math.max(1, Math.round(lvl))) - 1] : null;
  const credit = planCredit(credits.data, quotaResets);

  async function submit() {
    if (phase !== "form") return;
    setError(null);
    setPhase("saving");
    const attempt = readAttempt();
    const api: AttemptApi = {
      listGoals: async () => (await apiGet<{ goals: TrainingGoal[] }>("/goals")).goals,
      createGoal: (body) => apiPost<TrainingGoal>("/goals", body),
      updateGoal: (id, body) => apiPatch<TrainingGoal>(`/goals/${id}`, body),
      createDraft: (body) => createDraft.mutateAsync({ body }),
      deleteDraft: (id) => deleteDraft.mutateAsync(id),
    };
    let draft: ProgramDraft | null = null;
    try {
      // 1. The goal (a race, or a habit goal without date).
      const goal = await ensureGoal(api, attempt, race
        ? { type: "race", name: goalName(state), sports: ["running"], priority: "primary", race_date: state.date, distance_km: km, target_time_seconds: targetSeconds }
        : { type: state.goal === "forma" ? "fitness" : "consistency", name: goalName(state), sports: ["running"], priority: "primary" });
      queryClient.invalidateQueries({ queryKey: ["training-goals"] });
      // 2. Availability: the days, and the longest day allowed (weekend cap). Read again:
      // the revision on screen may be the one an earlier try has already replaced.
      const current = (await constraints.refetch({ throwOnError: true })).data;
      await saveConstraints.mutateAsync({
        expected_revision: current?.revision ?? 0,
        available_days: [...new Set([...state.days, state.longDay])].sort(),
        ...wizardTimes(state.weekday, state.weekend, state.longDay),
        max_sessions_per_day: state.avoid.includes("Doppie sedute") ? 1 : current?.max_sessions_per_day ?? 1,
      });
      // 3. The draft, then the generation (the credit is reserved there).
      draft = await ensureDraft(api, attempt, { name: goalName(state), source: "ai", mode: "new", goal_id: goal.id, inputs: { sports: ["running"], user_prompt: preferencesPrompt(state), start_date: shiftDateKey(currentDayKey(), 1) } }, () => crypto.randomUUID());
      const needsGeneration = draft.status !== "generating" && draft.status !== "active" && !draft.sessions?.length;
      if (needsGeneration) await generate.mutateAsync({ id: draft.id, body: { expected_revision: draft.revision } });
      queryClient.invalidateQueries({ queryKey: ["credits"] });
      sessionStorage.removeItem(STORAGE);
      writeAttempt(null);
      router.replace(`/week/programs/drafts/${draft.id}`);
    } catch (e) {
      setPhase("form");
      if (isQuotaError(e)) {
        setQuotaResets(e.resetsAt);
        queryClient.invalidateQueries({ queryKey: ["credits"] });
        if (draft) {
          deleteDraft.mutate(draft.id);
          writeAttempt({ goalId: attempt.goalId });
        }
        return;
      }
      setError(e instanceof Error ? e.message : "Non sono riuscito a salvare. Le tue scelte sono ancora qui: riprova.");
    }
  }

  if (phase === "saving") return <GenerationStage step={0} done={false} />;

  if (step === 1) return <GoalStep state={state} set={set} onBack={back} onNext={() => go(2)} prediction={predictionView} timeError={timeError} />;
  if (step === 2) return <TimeStep state={state} set={set} onBack={back} onNext={() => go(3)} />;
  if (step === 3) return <PrefStep state={state} set={set} onBack={back} onNext={() => go(4)} />;
  return (
    <SummaryStep
      state={state}
      phases={phases}
      weeks={weeks}
      growthPct={growthPct}
      credit={credit}
      busy={false}
      error={error}
      quotaError={quotaResets ? `Il piano su misura di questo mese è già stato usato. Torna il ${dayMonth(toDateKey(new Date(quotaResets)))}: intanto puoi importare un file o comporlo tu.` : null}
      onBack={back}
      onCreate={submit}
    />
  );
}

function Mounted() {
  // sessionStorage restore: client only.
  return useMounted() ? <CreateFlow /> : null;
}

/** `crea_obiettivo` → `crea_tempo` → `crea_pref` → `crea_riepilogo` (`?passo=1..4`). */
export default function CreatePlanPage() {
  return (
    <Suspense fallback={null}>
      <Mounted />
    </Suspense>
  );
}
