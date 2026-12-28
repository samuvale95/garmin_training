"use client";

import { Button, Card, Chip, Field, Tag } from "@/components/v2";
import { countdownLabel, distanceLabel, formatTargetTime, targetPaceSecPerKm } from "@/lib/raceGoal";
import { formatFullDate, formatPaceValue } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";
import { useTodayKey } from "@/lib/today";
import type { RaceGoal } from "@/lib/types";
import s from "./goal.module.css";

/** The distances offered as one tap; anything else is typed in km. */
export const PRESET_DISTANCES: { label: string; km: number }[] = [
  { label: "5 km", km: 5 },
  { label: "10 km", km: 10 },
  { label: "mezza", km: 21.0975 },
  { label: "maratona", km: 42.195 },
];

export function GoalSummary({ goal, onEdit }: { goal: RaceGoal; onEdit: () => void }) {
  const pace = targetPaceSecPerKm(goal);
  const units = useDisplayUnits();
  useTodayKey(); // the countdown follows midnight
  return (
    <>
      <Card>
        <div className={s.top}>
          <span className="t-lbl">{goal.phase === "gara passata" ? "gara corsa" : "obiettivo"}</span>
          {goal.phase && goal.phase !== "gara passata" && <Tag tone="brand">{goal.phase}</Tag>}
        </div>
        <h2 className={s.title} style={{ marginTop: 8 }}>{goal.name?.trim() || distanceLabel(goal.distance_km, units)}</h2>
        <p className={s.small}>{formatFullDate(goal.race_date)}</p>
        <p className={s.countdown}>{countdownLabel(goal)}</p>
        <div className={s.chips}>
          <Tag>{distanceLabel(goal.distance_km, units)}</Tag>
          {goal.target_time_seconds != null ? (
            <>
              <Tag>obiettivo {formatTargetTime(goal.target_time_seconds)}</Tag>
              {pace != null && <Tag>{formatPaceValue(pace, units)}</Tag>}
            </>
          ) : (
            <Tag>senza tempo obiettivo</Tag>
          )}
        </div>
      </Card>
      <div className={s.pad}>
        <Button variant="secondary" icon="edit" onClick={onEdit} data-track="settings.goal.onedit">
          Modifica
        </Button>
      </div>
    </>
  );
}

export interface GoalFormProps {
  name: string;
  setName: (v: string) => void;
  raceDate: string;
  setRaceDate: (v: string) => void;
  distanceKm: string;
  setDistanceKm: (v: string) => void;
  targetTime: string;
  setTargetTime: (v: string) => void;
  error: string | null;
  onSave: () => void;
  onCancel: () => void;
  onClear?: () => void;
}

export function RaceForm(p: GoalFormProps) {
  return (
    <Card as="div">
      <Field label="Che gara è" value={p.name} onChange={(e) => p.setName(e.target.value)} placeholder="Maratona di Firenze" />
      <Field label="Quando" type="date" value={p.raceDate} onChange={(e) => p.setRaceDate(e.target.value)} />
      <div className={s.group}>
        <span className={s.groupLbl}>Distanza</span>
        <div className="ui-chips" role="group" aria-label="Distanze comuni">
          {PRESET_DISTANCES.map((preset) => (
            <Chip key={preset.label} selected={Math.abs(Number(p.distanceKm.replace(",", ".")) - preset.km) < 0.001} onClick={() => p.setDistanceKm(String(preset.km))} data-track="settings.goal.setdistancekm">
              {preset.label}
            </Chip>
          ))}
        </div>
      </div>
      <Field
        label="Distanza in chilometri"
        unit="km"
        inputMode="decimal"
        value={p.distanceKm}
        onChange={(e) => p.setDistanceKm(e.target.value.replace(/[^\d.,]/g, ""))}
        placeholder="21,0975"
      />
      <Field
        label="Tempo obiettivo (facoltativo)"
        value={p.targetTime}
        onChange={(e) => p.setTargetTime(e.target.value)}
        placeholder="3:15:00"
        inputMode="numeric"
        hint='Senza tempo obiettivo va benissimo: "arrivare in fondo" è un obiettivo, e non lo trasformo in un ritmo.'
      />
      {p.error && (
        <p className={`${s.alert} ${s.cardAlert}`} role="alert">
          {p.error}
        </p>
      )}
      <div className={s.actions}>
        <Button onClick={p.onSave} data-track="settings.goal.onsave">
          Salva
        </Button>
        <Button variant="secondary" onClick={p.onCancel} data-track="settings.goal.oncancel">
          Annulla
        </Button>
        {p.onClear && (
          <Button variant="ghost" onClick={p.onClear} data-track="settings.goal.onclear">
            Togli la gara
          </Button>
        )}
      </div>
    </Card>
  );
}
