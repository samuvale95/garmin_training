"use client";

import { Button, Card, EmptyState, ErrorState, ScreenHeader, Skeleton } from "@/components/v2";
import { useEvaluateGoal, useGoalEvaluations, useTrainingGoals } from "@/lib/programDrafts";
import { usePlanListQuery } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { formatDistance, formatFullDate } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";
import { formatTargetTime } from "@/lib/raceGoal";
import { raceAssessment, selectRaceGoal } from "@/lib/selectedRaceGoal";
import s from "./goal.module.css";

function duration(value: unknown): string | null {
  return typeof value === "number" && value > 0 ? formatTargetTime(value) : null;
}

/** A chosen race (`?goalId=`): its stored evaluation, prediction and plan fit. */
export function SelectedRace({ goalId }: { goalId: string }) {
  const units = useDisplayUnits();
  const goals = useTrainingGoals();
  const programs = usePlanListQuery();
  const evaluations = useGoalEvaluations(goalId);
  const evaluate = useEvaluateGoal();
  const goal = selectRaceGoal(goals.data?.goals, goalId);
  useScreenReady(!goals.isPending && (!goal || !evaluations.isPending));

  if (goals.isPending || (goal && evaluations.isPending))
    return (
      <div className={s.screen}>
        <ScreenHeader title="Gara" back="/week/goals" />
        <Card>
          <Skeleton width="60%" height={20} />
          <Skeleton height={110} radius={14} style={{ marginTop: 12 }} />
        </Card>
      </div>
    );
  if (goals.isError)
    return (
      <div className={s.screen}>
        <ScreenHeader title="Gara" back="/week/goals" />
        <ErrorState title="Gara non caricata" body="Non riesco a caricare la gara." actions={<Button variant="secondary" onClick={() => goals.refetch()} data-track="settings.goal.retry">Riprova</Button>} />
      </div>
    );
  if (!goal)
    return (
      <div className={s.screen}>
        <ScreenHeader title="Gara" back="/week/goals" />
        <EmptyState art="vuoto" title="Gara non trovata" body="Apri l’elenco degli obiettivi e scegli una gara." action={<Button href="/week/goals" data-track="settings.goal.to-goals">Vai agli obiettivi</Button>} />
      </div>
    );

  const latest = evaluations.data?.evaluations[0];
  const stale = latest?.goal_revision != null && latest.goal_revision !== goal.revision;
  const prediction = stale ? null : raceAssessment(latest?.progress?.evidence, "race_prediction");
  const fit = stale ? null : raceAssessment(latest?.progress?.evidence, "race_plan_fit");
  const low = duration(prediction?.predicted_low_seconds);
  const high = duration(prediction?.predicted_high_seconds);
  const predicted = low && high ? `${low}–${high}` : duration(prediction?.predicted_time_seconds);
  const linked = goal.linked_program_ids?.map((id) => programs.data?.plans.find((p) => p.id === id)?.name ?? "Programma conservato nello storico") ?? [];
  const missing = Array.isArray(latest?.quality?.missing_data) ? (latest?.quality?.missing_data as unknown[]) : [];

  return (
    <div className={s.screen}>
      <ScreenHeader title="Gara" back="/week/goals" />
      <Card>
        <h2 className={s.title}>{goal.name}</h2>
        <p className={s.small}>
          {goal.race_date ? formatFullDate(goal.race_date) : "Data non indicata"} · {goal.distance_km != null ? formatDistance(goal.distance_km, units, 2) : "Distanza non indicata"}
          {goal.target_time_seconds ? ` · obiettivo ${formatTargetTime(goal.target_time_seconds)}` : ""}
        </p>
        <p className={s.sub}>
          Programmi collegati: {linked.length ? linked.join(", ") : "nessuno"}. La previsione considera questa gara, le attività disponibili e solo le sedute dei programmi collegati.
        </p>
        <div className={s.actions}>
          <Button busy={evaluate.isPending} busyLabel="Aggiorno…" onClick={() => evaluate.mutate(goal.id)} data-track="settings.goal.evaluate-selected">
            Aggiorna previsione
          </Button>
          <Button variant="secondary" icon="edit" href={`/week/goals?edit=${encodeURIComponent(goal.id)}`} data-track="settings.goal.edit-selected">
            Modifica obiettivo
          </Button>
        </div>
        {evaluate.isError && (
          <p role="alert" className={`${s.alert} ${s.cardAlert}`}>
            {evaluate.error.message}
          </p>
        )}
        {evaluations.isError && (
          <p role="alert" className={`${s.alert} ${s.cardAlert}`}>
            Non riesco a caricare la previsione.
          </p>
        )}
      </Card>

      {!latest && !evaluations.isError && (
        <Card variant="warn">
          <h3 className={s.title}>Previsione non ancora calcolata</h3>
          <p className={s.sub}>Aggiornala per usare attività e programmi disponibili.</p>
        </Card>
      )}
      {stale && (
        <Card variant="warn">
          <h3 className={s.title}>Obiettivo modificato dopo l’ultima valutazione</h3>
          <p className={s.sub}>Aggiorna la previsione per includere i dati attuali della gara.</p>
        </Card>
      )}
      {latest && !stale && (
        <>
          <Card>
            <h3 className="t-lbl">Previsione della gara</h3>
            {prediction ? (
              <>
                <p className={s.title} style={{ marginTop: 8 }}>{typeof prediction.headline === "string" ? prediction.headline : "Stima non disponibile"}</p>
                {predicted && <p className={s.big}>{predicted}</p>}
                {typeof prediction.summary === "string" && <p className={s.sub}>{prediction.summary}</p>}
                {typeof prediction.prediction_basis === "string" && <p className={s.small}>Base della stima: {prediction.prediction_basis}</p>}
              </>
            ) : (
              <p className={s.sub}>Questa valutazione non contiene una previsione della gara. Aggiornala.</p>
            )}
            <p className={s.small}>Una stima non conferma il risultato effettivo della gara.</p>
          </Card>
          <Card>
            <h3 className="t-lbl">Programmi collegati e preparazione</h3>
            {fit ? (
              <>
                <p className={s.title} style={{ marginTop: 8 }}>{typeof fit.headline === "string" ? fit.headline : "Valutazione del programma non disponibile"}</p>
                {typeof fit.sessions_ahead === "number" && <p className={s.small}>Sedute previste prima della gara: {fit.sessions_ahead}</p>}
              </>
            ) : (
              <p className={s.sub}>Nessuna analisi del programma in questa valutazione.</p>
            )}
            {linked.length === 0 && <p className={s.small}>Collega un programma per valutare le sedute rispetto alla gara.</p>}
          </Card>
          {missing.length > 0 && (
            <Card variant="warn">
              <h3 className="t-lbl">Limiti dei dati</h3>
              {missing.map((m, i) => (
                <p key={i} className={s.sub}>{String(m)}</p>
              ))}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
