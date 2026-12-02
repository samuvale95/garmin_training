"use client";
import { TargetIcon as ScreenSymbol } from "@/components/Icons";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { SlideUp } from "@/components/motion/primitives";
import { useMountOnce } from "@/lib/motion";
import { useCalendarAccess } from "@/lib/guards";
import { useGoalFit, useGoalFitNarrative, useGoalPrediction, useGoalPredictionNarrative, usePlanQuery, useRaceGoal, useSetRaceGoal } from "@/lib/queries";
import { useGoalSessions } from "@/lib/goalSessions";
import { GoalFitBlock } from "@/components/GoalFitBlock";
import { GoalPredictionCard } from "@/components/GoalPredictionCard";
import { countdownLabel, distanceLabel, formatPaceSecPerKm, formatTargetTime, targetPaceSecPerKm } from "@/lib/raceGoal";
import { formatFullDate } from "@/lib/format";
import { toDateKey } from "@/lib/sessionVisuals";
import type { RaceGoal } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { SelectedRaceGoal } from "@/components/SelectedRaceGoal";
import { Skeleton } from "@/components/motion/primitives";

/** The distances offered as one tap. Anything else is typed in km -- these are only
 * the four that account for nearly every race a plan gets written for. */
const PRESET_DISTANCES: { label: string; km: number }[] = [
  { label: "5 km", km: 5 },
  { label: "10 km", km: 10 },
  { label: "mezza", km: 21.0975 },
  { label: "maratona", km: 42.195 },
];

/** `H:MM:SS` / `MM:SS` typed by a person, as seconds. `null` for anything else --
 * including a bare number, which is ambiguous by a factor of sixty. */
function parseTargetTime(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(":");
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\d+$/.test(p))) return null;
  const values = parts.map(Number);
  if (values.slice(1).some((v) => v > 59)) return null;
  return values.length === 2 ? values[0] * 60 + values[1] : values[0] * 3600 + values[1] * 60 + values[2];
}

/** Set, change or clear the race the plan is written for.
 *
 * The YAML file can state a `goal:` block and is still the way a plan arrives, but the
 * app has been editing the plan (dragging sessions between days, rewriting steps) since
 * long before this screen -- so a race date typed here is the same kind of edit, and
 * travels back into the file on the next download.
 */
function LegacyRaceGoalSettingsPage() {
  const animate = useMountOnce("settings-goal");
  const router = useRouter();
  const { data: plan, isHydrated } = usePlanQuery();
  const setRaceGoal = useSetRaceGoal();

  // Live Garmin-calendar mode has no plan to hold a goal, so it gets its own storage
  // (see `useRaceGoal`) -- this is the one thing on this screen that works with or
  // without a plan; everything below it still needs one.
  const access = useCalendarAccess();
  const liveMode = !plan && access.garminConnected;
  const hasTrainingContext = !!plan || access.garminConnected;
  // Neither answer is final until the plan has been restored *and*, if there wasn't
  // one, the Garmin status check has landed -- otherwise a live-mode account would
  // flash the "prima serve un piano" wall for a tick before its calendar shows up.
  const stillDeciding = !isHydrated || (!plan && !access.ready);
  const { goal } = useRaceGoal(plan ?? null, isHydrated && (!!plan || access.ready));

  const todayKey = toDateKey(new Date());
  // The sessions already there, read against whatever race is set. This is the whole
  // point of the block below: a goal named today is compared with workouts written
  // weeks (or, for a live calendar, days) ago, without importing anything again. The
  // range is shared with Oggi (see useGoalSessions).
  const { sessions, workoutsQuery } = useGoalSessions({ plan, goal, todayKey, liveMode });
  useScreenReady(isHydrated && !(liveMode && workoutsQuery.isPending));
  const upcomingSessions = sessions.filter((s) => s.date >= todayKey).length;

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [raceDate, setRaceDate] = useState("");
  const [distanceKm, setDistanceKm] = useState("");
  const [targetTime, setTargetTime] = useState("");
  const [error, setError] = useState<string | null>(null);

  const fitQuery = useGoalFit(sessions, goal, !!goal && !editing);
  const fitNarrative = useGoalFitNarrative(sessions, goal, !!goal && !editing && !!fitQuery.data);
  const predictionQuery = useGoalPrediction(sessions, goal, !!goal && !editing);
  const predictionNarrative = useGoalPredictionNarrative(sessions, goal, !!goal && !editing && !!predictionQuery.data);

  function startEdit() {
    // Goals are created and changed in Piano → Obiettivi now: the old in-place form saved
    // through `PUT /goal`, which the server refuses, so every edit was silently lost.
    router.push("/week/goals?from=%2Fsettings%2Fgoal");
  }

  function save() {
    if (!raceDate) return setError("Serve la data della gara.");
    const km = Number(distanceKm.replace(",", "."));
    if (!Number.isFinite(km) || km <= 0) return setError("Serve una distanza in chilometri.");
    const seconds = targetTime.trim() ? parseTargetTime(targetTime) : null;
    if (targetTime.trim() && seconds == null) return setError("Il tempo obiettivo va scritto come 3:15:00 o 42:30.");

    // `phase` and `days_to_race` are deliberately absent: the server computes them from
    // the date and they come back on the next save (see `useSetRaceGoal`).
    const next: RaceGoal = {
      race_date: raceDate,
      distance_km: km,
      name: name.trim() || null,
      target_time_seconds: seconds,
    };
    setRaceGoal(next);
    setEditing(false);
  }

  function clearGoal() {
    setRaceGoal(null);
    setEditing(false);
  }

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/settings" />
          <h1 style={{ font: "600 20px/1.1 var(--font-sans)", letterSpacing: "-.02em", margin: 0 }}>
            <ScreenSymbol className="heading-symbol" aria-hidden="true" />Obiettivo
          </h1>
        </div>
      </div>

      {stillDeciding ? (
        <p className="card-text">Carico…</p>
      ) : !hasTrainingContext ? (
        <SlideUp active={animate} delayMs={100} className="card stack">
          <div>
            <p className="card-title">Prima serve un allenamento</p>
            <p className="card-text font-serif-italic">
              La gara si legge contro sedute che esistono già: importa un piano, o collega Garmin
              e torna qui.
            </p>
          </div>
          <div>
            <button data-track="settings.goal.router-push"
              type="button"
              onClick={() => router.push("/import")}
              className="btn"
              data-variant="primary"
            >
              Importa un piano
            </button>
          </div>
        </SlideUp>
      ) : editing ? (
        <GoalForm
          name={name}
          setName={setName}
          raceDate={raceDate}
          setRaceDate={setRaceDate}
          distanceKm={distanceKm}
          setDistanceKm={setDistanceKm}
          targetTime={targetTime}
          setTargetTime={setTargetTime}
          error={error}
          onSave={save}
          onCancel={() => setEditing(false)}
          onClear={goal ? clearGoal : undefined}
          animate={animate}
        />
      ) : goal ? (
        <>
          <GoalSummary goal={goal} animate={animate} onEdit={startEdit} />
          {predictionQuery.data && (
            <GoalPredictionCard prediction={predictionQuery.data} narrative={predictionNarrative.data?.text} animate={animate} delayMs={180} />
          )}
          {fitQuery.data ? (
            <section className="section">
              <div className="section-head">
                <h2 className="section-title">Il piano che hai già</h2>
              </div>
              <GoalFitBlock fit={fitQuery.data} narrative={fitNarrative.data?.text} animate={animate} delayMs={240} />
            </section>
          ) : fitQuery.isLoading ? (
            <p className="card-text">Sto rileggendo il piano…</p>
          ) : null}
        </>
      ) : (
        <SlideUp active={animate} delayMs={100} className="card stack">
          <div>
            <p className="card-title">{plan ? "Nessuna gara nel piano" : "Nessuna gara impostata"}</p>
            <p className="card-text font-serif-italic">
              Si allena meglio sapendo per cosa. Dimmi che gara stai preparando e quando:
              serve a capire in che punto della preparazione sei, e cosa proporti quando una
              giornata storta consiglia di cambiare la seduta.
            </p>
            {/* The same promise the card on Oggi makes, kept where it gets fulfilled:
                nothing is re-imported, the sessions already there get read again. */}
            {upcomingSessions > 0 && (
              <p className="card-text font-serif-italic">
                Le <span className="font-mono" style={{ fontSize: 14, fontStyle: "normal" }}>{upcomingSessions}</span> sedute che
                hai già in calendario restano dove sono: le rileggo per dirti se ti portano lì.
              </p>
            )}
          </div>
          <div>
            <button data-track="settings.goal.startedit"
              type="button"
              onClick={startEdit}
              className="btn"
              data-variant="primary"
            >
              Aggiungi la gara
            </button>
          </div>
        </SlideUp>
      )}

      {plan && (
        <p className="field-hint" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: 0, lineHeight: 1.4 }}>
          Puoi anche scriverla nel file, come blocco <span className="font-mono">goal:</span> sopra{" "}
          <span className="font-mono">sessions:</span> — e quello che imposti qui torna nel file quando lo scarichi.
        </p>
      )}
    </div>
  );
}

function RaceGoalSettingsContent() {
  const goalId = useSearchParams().get("goalId");
  return goalId ? <SelectedRaceGoal goalId={goalId} /> : <LegacyRaceGoalSettingsPage />;
}

export default function RaceGoalSettingsPage() {
  return <Suspense fallback={<Skeleton height={150} />}><RaceGoalSettingsContent /></Suspense>;
}

function GoalSummary({ goal, animate, onEdit }: { goal: RaceGoal; animate: boolean; onEdit: () => void }) {
  const pace = targetPaceSecPerKm(goal);

  return (
    <div className="stack">
      <SlideUp active={animate} delayMs={100} className="card" style={{ position: "relative", overflow: "hidden", background: "var(--inchiostro)", color: "var(--crema)", padding: 22 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <span className="font-mono" style={{ fontSize: 12, color: "var(--inchiostro-su-scuro)" }}>
            {goal.phase === "gara passata" ? "gara corsa" : "obiettivo"}
          </span>
          {goal.phase && goal.phase !== "gara passata" && (
            <span className="badge" style={{ background: "rgba(246,238,218,.14)", color: "var(--crema)" }}>{goal.phase}</span>
          )}
        </div>

        <p style={{ font: "600 26px/1.1 var(--font-sans)", letterSpacing: "-.02em", margin: "10px 0 2px" }}>
          {goal.name?.trim() || distanceLabel(goal.distance_km)}
        </p>
        <p style={{ fontSize: 12.5, color: "var(--inchiostro-su-scuro)", margin: 0 }}>{formatFullDate(goal.race_date)}</p>

        <p className="font-mono" style={{ fontSize: 30, fontWeight: 500, letterSpacing: "-.02em", color: "var(--corallo)", margin: "18px 0 0" }}>
          {countdownLabel(goal)}
        </p>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", marginTop: 14 }}>
          <span className="font-mono" style={{ fontSize: 13, color: "var(--inchiostro-su-scuro)" }}>{distanceLabel(goal.distance_km)}</span>
          {goal.target_time_seconds != null ? (
            <>
              <span className="font-mono" style={{ fontSize: 13, color: "var(--inchiostro-su-scuro)" }}>
                obiettivo {formatTargetTime(goal.target_time_seconds)}
              </span>
              {pace != null && (
                <span className="font-mono" style={{ fontSize: 13, color: "var(--inchiostro-su-scuro)" }}>{formatPaceSecPerKm(pace)}/km</span>
              )}
            </>
          ) : (
            <span className="font-serif-italic" style={{ fontSize: 14, color: "var(--inchiostro-su-scuro)" }}>senza tempo obiettivo</span>
          )}
        </div>
      </SlideUp>

      <SlideUp active={animate} delayMs={200}>
        <button data-track="settings.goal.onedit"
          type="button"
          onClick={onEdit}
          className="btn"
          data-block
        >
          Modifica
        </button>
      </SlideUp>
    </div>
  );
}

function GoalForm({
  name,
  setName,
  raceDate,
  setRaceDate,
  distanceKm,
  setDistanceKm,
  targetTime,
  setTargetTime,
  error,
  onSave,
  onCancel,
  onClear,
  animate,
}: {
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
  animate: boolean;
}) {
  return (
    <SlideUp active={animate} delayMs={80} className="card stack" style={{ gap: 16 }}>
      <label className="field">
        <span>Che gara è</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Maratona di Firenze" />
      </label>

      <label className="field">
        <span>Quando</span>
        <input type="date" value={raceDate} onChange={(e) => setRaceDate(e.target.value)} className="font-mono" />
      </label>

      <div className="stack" style={{ gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>Distanza</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {PRESET_DISTANCES.map((preset) => {
            const selected = Math.abs(Number(distanceKm.replace(",", ".")) - preset.km) < 0.001;
            return (
              <button data-track="settings.goal.setdistancekm"
                key={preset.label}
                type="button"
                onClick={() => setDistanceKm(String(preset.km))}
                className="btn"
                data-size="sm"
                data-variant={selected ? "primary" : undefined}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <label className="field">
          <span className="sr-only">Distanza in chilometri</span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              inputMode="decimal"
              value={distanceKm}
              onChange={(e) => setDistanceKm(e.target.value.replace(/[^\d.,]/g, ""))}
              placeholder="21,0975"
              className="font-mono"
              style={{ flex: 1 }}
            />
            <span style={{ fontSize: 13, color: "var(--ink-2)", fontWeight: 600 }}>km</span>
          </div>
        </label>
      </div>

      <label className="field">
        <span>Tempo obiettivo (facoltativo)</span>
        <input
          value={targetTime}
          onChange={(e) => setTargetTime(e.target.value)}
          placeholder="3:15:00"
          inputMode="numeric"
          className="font-mono"
        />
        <span className="field-hint">
          Senza tempo obiettivo va benissimo: &quot;arrivare in fondo&quot; è un obiettivo, e non lo trasformo in un ritmo.
        </span>
      </label>

      {error && (
        <div className="notice" data-tone="danger" role="alert">
          <p>{error}</p>
        </div>
      )}

      <div style={{ display: "flex", gap: 10 }}>
        <button data-track="settings.goal.oncancel"
          type="button"
          onClick={onCancel}
          className="btn"
        >
          Annulla
        </button>
        <button data-track="settings.goal.onsave"
          type="button"
          onClick={onSave}
          className="btn"
          data-variant="primary"
          style={{ flex: 1 }}
        >
          Salva
        </button>
      </div>

      {onClear && (
        <button data-track="settings.goal.onclear"
          type="button"
          onClick={onClear}
          className="btn"
          data-variant="danger"
          data-block
        >
          Togli la gara
        </button>
      )}
    </SlideUp>
  );
}
