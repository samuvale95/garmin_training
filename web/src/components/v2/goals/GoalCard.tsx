"use client";

import { useState } from "react";
import { Button, Card, Tag, type TagTone } from "@/components/v2";
import { GOAL_TYPES, useEvaluateGoal, useGoalEvaluations, useSaveTrainingGoal, useDeleteTrainingGoal, type TrainingGoal } from "@/lib/programDrafts";
import { formatDistance, formatFullDate } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";
import { formatTargetTime } from "@/lib/raceGoal";
import s from "./goals.module.css";

const STATES: Record<string, string> = {
  active: "Attivo",
  completed: "Concluso",
  archived: "Archiviato",
  insufficient_data: "Dati insufficienti",
  on_track: "In linea",
  needs_review: "Da rivedere",
  achieved: "Raggiunto",
};
const STATE_TONE: Record<string, TagTone> = { active: "ok", on_track: "ok", achieved: "ok", needs_review: "warn", insufficient_data: "warn" };

export function GoalCard({ goal, programs, onEdit }: { goal: TrainingGoal; programs: Array<{ id: string; name: string }>; onEdit: () => void }) {
  const units = useDisplayUnits();
  useGoalEvaluations(goal.id);
  const evaluate = useEvaluateGoal();
  const save = useSaveTrainingGoal();
  const del = useDeleteTrainingGoal();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const linked = goal.linked_program_ids?.map((id) => programs.find((p) => p.id === id)?.name ?? "Programma conservato").join(", ");
  const err = evaluate.error ?? save.error ?? del.error;

  return (
    <Card as="article" data-track="goals.card">
      <div className={s.topline}>
        <h2 className={s.name}>{goal.name}</h2>
        <Tag tone={STATE_TONE[goal.status] ?? "neutral"}>{STATES[goal.status] ?? goal.status}</Tag>
      </div>
      <p className={s.details}>
        {GOAL_TYPES[goal.type]} · {goal.priority === "primary" ? "Principale" : "Secondario"}
        {goal.distance_km != null ? ` · ${formatDistance(goal.distance_km, units, 2)}` : ""}
        {goal.elevation_gain_m != null ? ` · D+ ${goal.elevation_gain_m} m` : ""}
      </p>
      {goal.description && <p className={s.desc}>{goal.description}</p>}

      <dl className={s.facts}>
        {goal.type === "race" && (
          <div>
            <dt>Dettagli gara</dt>
            <dd>
              {goal.race_date ? formatFullDate(goal.race_date) : "Data non indicata"}
              {goal.target_time_seconds ? ` · Obiettivo ${formatTargetTime(goal.target_time_seconds)}` : " · Senza tempo obiettivo"}
            </dd>
          </div>
        )}
        {(goal.type === "consistency" || goal.type === "maintenance") && (
          <div>
            <dt>Frequenza</dt>
            <dd>{goal.success_criterion?.target != null ? `${goal.success_criterion.target} sedute a settimana` : "Frequenza libera"}</dd>
          </div>
        )}
        {goal.type !== "race" && (goal.review_date || goal.deadline) && (
          <div>
            <dt>Data prevista</dt>
            <dd>{formatFullDate((goal.review_date ?? goal.deadline)!)}</dd>
          </div>
        )}
        <div>
          <dt>Programmi collegati</dt>
          <dd>{linked || "Nessuno collegato al momento."}</dd>
        </div>
      </dl>

      <div className={s.actions}>
        <Button variant="secondary" icon="edit" inline onClick={onEdit} data-track="goals.edit">
          Modifica
        </Button>
        {goal.type === "race" && (
          <Button variant="secondary" inline href={`/settings/goal?goalId=${encodeURIComponent(goal.id)}`} data-track="goals.race-prediction">
            Previsione gara
          </Button>
        )}
        {!goal.linked_program_ids?.length && goal.status === "active" && (
          <Button variant="secondary" inline href={`/week/programs/new?goalId=${encodeURIComponent(goal.id)}`} data-track="goals.create-program">
            Crea programma
          </Button>
        )}
      </div>
      <div className={s.quiet}>
        {goal.status === "active" && (
          <Button
            variant="ghost"
            inline
            disabled={save.isPending}
            disabledReason="in_caricamento"
            onClick={() => save.mutate({ id: goal.id, body: { expected_revision: goal.revision, status: "archived" } })}
            data-track="goals.archive"
          >
            Archivia
          </Button>
        )}
        <Button variant="ghost" inline icon="trash" className={s.danger} disabled={del.isPending} disabledReason="in_caricamento" onClick={() => setConfirmDelete(true)} data-track="goals.delete">
          Elimina obiettivo
        </Button>
      </div>

      {confirmDelete && (
        <div className={s.confirm} role="group" aria-labelledby={`del-${goal.id}`}>
          <h3 id={`del-${goal.id}`}>Eliminare definitivamente “{goal.name}”?</h3>
          <p>L’obiettivo verrà rimosso. I programmi e le sedute già nel calendario non verranno cancellati.</p>
          <div className={s.formActions}>
            <Button
              className={s.dangerFill}
              busy={del.isPending}
              busyLabel="Elimino…"
              onClick={() => {
                del.mutate(goal.id);
                setConfirmDelete(false);
              }}
              data-track="goals.delete-confirm"
            >
              Conferma eliminazione
            </Button>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)} data-track="goals.delete-cancel">
              Annulla
            </Button>
          </div>
        </div>
      )}

      {err && (
        <p role="alert" className={s.alert}>
          {err.message}
        </p>
      )}
    </Card>
  );
}
