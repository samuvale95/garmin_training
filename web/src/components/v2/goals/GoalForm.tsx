"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/ErrorNotice";
import { describeError } from "@/lib/errorText";
import { useStoredForm } from "@/lib/storedForm";
import { Button, Card, ChipGroup, Field, Segmented } from "@/components/v2";
import { GOAL_TYPES, useSaveTrainingGoal, type GoalType, type TrainingGoal } from "@/lib/programDrafts";
import { formatTargetTime } from "@/lib/raceGoal";
import { parseGoalTargetTime } from "@/lib/goalTargetTime";
import s from "./goals.module.css";
import { formatDistanceInput, toKilometers } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";

const SPORT_OPTIONS = [
  { value: "running", label: "Corsa" },
  { value: "running_trail", label: "Trail" },
  { value: "cycling", label: "Bici" },
  { value: "swimming", label: "Nuoto" },
  { value: "strength_training", label: "Forza" },
  { value: "calisthenics", label: "Calisthenics" },
  { value: "other", label: "Altro" },
] as const;

const TYPE_OPTIONS = (Object.entries(GOAL_TYPES) as [GoalType, string][]).map(([value, label]) => ({ value, label }));

/** Create or edit a training goal (same payload and endpoint as before). */
export function GoalForm({ goal, onSaved, onCancel }: { goal?: TrainingGoal; onSaved: (saved: TrainingGoal) => void; onCancel: () => void }) {
  const save = useSaveTrainingGoal();
  const units = useDisplayUnits();
  const initialSport = goal?.sports[0] === "running" && goal?.elevation_gain_m ? "running_trail" : goal?.sports[0] ?? "running";
  const form = useStoredForm(`goal:${goal?.id ?? "new"}`, {
    type: (goal?.type ?? (goal?.race_date ? "race" : "consistency")) as GoalType,
    name: goal?.name ?? "",
    description: goal?.description ?? "",
    sportChoice: initialSport as string,
    priority: (goal?.priority ?? "secondary") as "primary" | "secondary",
    date: goal?.race_date ?? goal?.deadline ?? goal?.review_date ?? "",
    target: goal?.success_criterion?.target != null ? String(goal.success_criterion.target) : "",
    // Null until typed: the field then shows the stored distance in the chosen unit, and
    // saving it untouched keeps the exact kilometres.
    typedDistance: null as string | null,
    elevationGain: goal?.elevation_gain_m != null ? String(goal.elevation_gain_m) : "",
    targetTime: goal?.target_time_seconds ? formatTargetTime(goal.target_time_seconds) : "",
    createAttempt: null as { body: string; id: string } | null,
  });
  const { type, name, description, sportChoice, priority, date, target, typedDistance, elevationGain, targetTime } = form.value;
  const setType = (next: GoalType) => form.set("type", next);
  const setName = (next: string) => form.set("name", next);
  const setDescription = (next: string) => form.set("description", next);
  const setSportChoice = (next: string) => form.set("sportChoice", next);
  const setPriority = (next: "primary" | "secondary") => form.set("priority", next);
  const setDate = (next: string) => form.set("date", next);
  const setTarget = (next: string) => form.set("target", next);
  const setDistance = (next: string) => form.set("typedDistance", next);
  const setElevationGain = (next: string) => form.set("elevationGain", next);
  const setTargetTime = (next: string) => form.set("targetTime", next);
  const distance = typedDistance ?? (goal?.distance_km != null ? formatDistanceInput(goal.distance_km, units) : "");
  const [timeError, setTimeError] = useState<string | null>(null);

  const isTrail = sportChoice === "running_trail";
  const actualSport = isTrail ? "running" : sportChoice;
  const frequency = type === "consistency" || type === "maintenance";
  const ongoing = frequency || type === "fitness";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (save.isPending || !name.trim()) return;
    const targetTimeSeconds = targetTime.trim() ? parseGoalTargetTime(targetTime) : null;
    if (type === "race" && targetTime.trim() && targetTimeSeconds == null) {
      setTimeError("Scrivi il tempo come 3:15:00 o 42:30.");
      return;
    }
    setTimeError(null);
    const criterion = frequency && target ? { metric: "sessions_per_week", target: Number(target), unit: "sedute/settimana" } : null;
    const body = {
      ...(goal ? { expected_revision: goal.revision } : {}),
      type,
      name: name.trim(),
      description: description.trim() || null,
      sports: [actualSport],
      priority,
      review_interval_days: 28,
      deadline: ongoing || type === "race" ? null : date || null,
      review_date: ongoing ? date || null : null,
      success_criterion: criterion,
      baseline: null,
      ...(type === "race"
        ? {
            race_date: date || null,
            distance_km: typedDistance == null ? (goal?.distance_km ?? null) : typedDistance ? toKilometers(Number(typedDistance), units) : null,
            elevation_gain_m: elevationGain ? Number(elevationGain) : null,
            target_time_seconds: targetTimeSeconds,
          }
        : { race_date: null, distance_km: null, elevation_gain_m: null, target_time_seconds: null }),
    };
    try {
      let requestId: string | undefined;
      if (!goal) {
        const serialized = JSON.stringify(body);
        const previous = form.value.createAttempt;
        requestId = previous?.body === serialized ? previous.id : crypto.randomUUID();
        if (previous?.id !== requestId) form.set("createAttempt", { body: serialized, id: requestId });
      }
      const saved = await save.mutateAsync({
        id: goal?.id,
        body: requestId ? { ...body, request_id: requestId } : body,
      });
      onSaved(saved);
    } catch {
      /* Error shown inline. */
    }
  }

  const namePlaceholder = type === "race" ? (isTrail ? "Es. Cortina Trail 48K" : "Es. Maratona di Firenze") : frequency ? "Es. 3 corse a settimana" : "Es. Rinforzo salite e stabilità";

  return (
    <Card as="div">
      <form onSubmit={submit}>
        <h2 className={s.formTitle}>{goal ? "Modifica obiettivo" : "Nuovo obiettivo"}</h2>

        <div className={s.group}>
          <span className={s.groupLbl}>Tipo di obiettivo</span>
          <ChipGroup label="Tipo di obiettivo" options={TYPE_OPTIONS} value={type} onChange={setType} track="goal-form.type" />
        </div>

        <div className={s.group}>
          <span className={s.groupLbl}>Sport di riferimento</span>
          <ChipGroup label="Sport di riferimento" options={SPORT_OPTIONS} value={sportChoice} onChange={setSportChoice} track="goal-form.sport" />
        </div>

        <Field label="Nome dell’obiettivo" value={name} onChange={(e) => setName(e.target.value)} required placeholder={namePlaceholder} data-track="goal-form.name" />

        {type === "race" && (
          <>
            <div className={s.two}>
              <Field label="Data della gara" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              <Field label="Distanza" unit={units} type="number" min="0.1" step="any" value={distance} onChange={(e) => setDistance(e.target.value)} placeholder={formatDistanceInput(42.195, units)} required />
            </div>
            <div className={s.two}>
              <Field
                label="Dislivello D+ (facoltativo)"
                unit="m"
                type="number"
                min="0"
                step="1"
                value={elevationGain}
                onChange={(e) => setElevationGain(e.target.value)}
                placeholder={isTrail ? "2600" : "150"}
                hint="Fondamentale per trail e gare di montagna."
                data-track="goal-form.elevation-gain"
              />
              <Field
                label="Tempo obiettivo (facoltativo)"
                type="text"
                inputMode="numeric"
                value={targetTime}
                onChange={(e) => {
                  setTargetTime(e.target.value);
                  setTimeError(null);
                }}
                placeholder="3:45:00 o 45:00"
                hint="Lascia vuoto se il traguardo è arrivare in fondo."
                error={timeError}
                data-track="goal-form.target-time"
              />
            </div>
          </>
        )}

        {frequency && (
          <Field label="Quante sedute a settimana?" type="number" min="1" max="14" step="1" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="3" data-track="goal-form.target" />
        )}

        {type !== "race" && !frequency && (
          <Field label="Data indicativa (facoltativa)" type="date" value={date} onChange={(e) => setDate(e.target.value)} hint="Entro quando vuoi raggiungerlo." />
        )}

        <div className="ui-fld">
          <label className="ui-fld-label" htmlFor="goal-form-notes">Note o dettagli (facoltativo)</label>
          <div className="ui-fld-box">
            <textarea id="goal-form-notes" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Indicazioni utili per te o per l'allenatore" />
          </div>
        </div>

        <div className={s.group}>
          <span className={s.groupLbl}>Priorità</span>
          <Segmented
            label="Priorità"
            options={[
              { value: "primary", label: "Principale" },
              { value: "secondary", label: "Secondario" },
            ]}
            value={priority}
            onChange={setPriority}
            track="goal-form.priority"
          />
        </div>

        {save.isError && <ErrorNotice advice={describeError(save.error, "Non sono riuscito a salvare l’obiettivo. Riprova.")} className={s.alert} />}

        <div className={s.formActions}>
          <Button type="submit" busy={save.isPending} busyLabel="Salvo…" data-track="goal-form.save">
            Salva obiettivo
          </Button>
          <Button variant="secondary" disabled={save.isPending} disabledReason="in_caricamento" onClick={onCancel} data-track="goal-form.cancel">
            Annulla
          </Button>
        </div>
      </form>
    </Card>
  );
}
