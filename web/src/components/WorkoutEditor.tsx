"use client";
import { ConfirmStrip } from "@/components/ConfirmStrip";
import { ModalDialog } from "@/components/ModalDialog";
import { ProgramIcon, PlusIcon, LightningIcon } from "@/components/Icons";
import { PencilIcon as ScreenSymbol } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Reorder } from "framer-motion";
import { PrimaryButton } from "@/components/motion/primitives";
import { ChipGroup } from "@/components/v2";
import { useMountOnce } from "@/lib/motion";
import { evaluateSessionSchedule } from "@/lib/moveWarnings";
import { findPlanSession, useSavePlanSession, useIsRewritten, usePlanListQuery, usePlanQuery, useRemoveSession } from "@/lib/queries";
import { useOnboarding } from "@/components/v2/onboarding/onboardingStore";
import { safeReturnHref, withReturnTo } from "@/lib/navigation";
import { ApiError } from "@/lib/apiClient";
import { isPlanLimitsConfirmation, describeError, type ErrorAdvice } from "@/lib/errorText";
import { ErrorNotice } from "@/components/ErrorNotice";
import { sessionDurationMinutes, parseDateKey, shiftDateKey } from "@/lib/sessionVisuals";
import { capitalize, formatFullDate, formatPaceMinSec, formatShortDate, formatPaceRange, formatDistanceInput, formatDistanceValue, toKilometers, parsePaceMinSec, stepTypeHint, stepTypeLabel } from "@/lib/format";
import { isRepeatBlock } from "@/lib/types";
import { useDisplayUnits, type DisplayUnits } from "@/lib/settings";
import { parseTargetRange, stripEditableSteps, validPoolLength } from "@/lib/workoutEditorSteps";
import type { MoveWarning, SessionStep, Sport, Step, StepType, TrainingSession } from "@/lib/types";
import { currentDayKey } from "@/lib/today";

const SPORT_CHIPS: { value: Sport; label: string }[] = [
  { value: "running", label: "Corsa" },
  { value: "cycling", label: "Bici" },
  { value: "calisthenics", label: "Calisthenics" },
  { value: "strength_training", label: "Forza" },
  { value: "swimming", label: "Nuoto" },
  { value: "other", label: "Riposo" },
];

// Common exercises resolve against the bundled Garmin catalogue in training_plan/exercises.py.
const EXERCISE_OPTIONS = [
  ["PULL_UP", "Trazioni"], ["CHIN_UP", "Trazioni presa supina"], ["PUSH_UP", "Piegamenti"],
  ["BODY_WEIGHT_DIP", "Dip"], ["INVERTED_ROW", "Rematore inverso"], ["AIR_SQUAT", "Squat"],
  ["LUNGE", "Affondi"], ["PLANK", "Plank"], ["SIDE_PLANK", "Plank laterale"],
  ["BURPEE", "Burpee"], ["GLUTE_BRIDGE", "Ponte glutei"], ["MOUNTAIN_CLIMBER", "Mountain climber"],
] as const;

// Rest days have no dedicated sport in the file format (training_plan.models.SUPPORTED_SPORTS
// has no "rest" value) -- the "Riposo" chip is stored as sport "other", same fallback the
// week screen already treats as a rest-like day when there is no session at all.
const STEP_TYPES: StepType[] = ["warmup", "interval", "recovery", "rest", "cooldown"];

const QUICK_PRESETS: Array<{
  id: string;
  label: string;
  sport: Sport;
  priority: "key" | "normal" | "optional";
  title: string;
  buildSteps: () => EditableItem[];
}> = [
  {
    id: "easy_run",
    label: "Corsa facile",
    sport: "running",
    priority: "normal",
    title: "Corsa facile 40 min",
    buildSteps: () => [
      { _id: newStepId(), type: "warmup", duration_type: "time", duration_value: 5 },
      { _id: newStepId(), type: "interval", duration_type: "time", duration_value: 30, target_pace: { slower_sec_per_km: 375, faster_sec_per_km: 335 } },
      { _id: newStepId(), type: "cooldown", duration_type: "time", duration_value: 5 },
    ],
  },
  {
    id: "intervals",
    label: "Ripetute",
    sport: "running",
    priority: "key",
    title: "Ripetute 6×800m",
    buildSteps: () => [
      { _id: newStepId(), type: "warmup", duration_type: "time", duration_value: 15 },
      {
        _id: newStepId(),
        reps: 6,
        steps: [
          { _id: newStepId(), type: "interval", duration_type: "distance", duration_value: 0.8, target_pace: { slower_sec_per_km: 270, faster_sec_per_km: 250 } },
          { _id: newStepId(), type: "recovery", duration_type: "time", duration_value: 2, target_pace: { slower_sec_per_km: 420, faster_sec_per_km: 360 } },
        ],
      },
      { _id: newStepId(), type: "cooldown", duration_type: "time", duration_value: 10 },
    ],
  },
  {
    id: "long_run",
    label: "Lungo",
    sport: "running",
    priority: "key",
    title: "Lungo 16 km",
    buildSteps: () => [
      { _id: newStepId(), type: "interval", duration_type: "distance", duration_value: 16, target_pace: { slower_sec_per_km: 365, faster_sec_per_km: 330 } },
    ],
  },
  {
    id: "strength",
    label: "Forza",
    sport: "strength_training",
    priority: "normal",
    title: "Forza e mobilità 35 min",
    buildSteps: () => [
      { _id: newStepId(), type: "warmup", duration_type: "time", duration_value: 8 },
      { _id: newStepId(), type: "interval", duration_type: "reps", duration_value: 12, exercise: "Squat a corpo libero", note: "3 serie controllate" },
      { _id: newStepId(), type: "interval", duration_type: "time", duration_value: 20, note: "Core e stabilità anca" },
    ],
  },
];

// Garmin's own bounds on a repeat group; the file format enforces the same range
// (training_plan.models.MIN_REPETITIONS/MAX_REPETITIONS).
const MIN_REPS = 2;
const MAX_REPS = 99;

let stepIdCounter = 0;
function newStepId(): string {
  stepIdCounter += 1;
  return `step-${stepIdCounter}`;
}

/** The editor's working copy of a session's steps.
 *
 * Everything the list renders carries an `_id`, including the blocks themselves, so
 * dragging and per-row edits address a stable identity rather than a position that
 * shifts under them. Stripped back out by `plainSteps` on save. */
type EditableStep = Step & { _id: string };
type EditableBlock = { _id: string; reps: number; steps: EditableStep[] };
type EditableItem = EditableStep | EditableBlock;

function isEditableBlock(item: EditableItem): item is EditableBlock {
  return "reps" in item;
}

function toEditable(items: SessionStep[]): EditableItem[] {
  return items.map((item) =>
    isRepeatBlock(item)
      ? { ...item, _id: newStepId(), reps: item.reps, steps: item.steps.map((s) => ({ ...s, _id: newStepId() })) }
      : { ...item, _id: newStepId() }
  );
}

function stepSummary(step: Step, units: DisplayUnits): string {
  const duration = step.duration_type === "distance" ? formatDistanceValue(step.duration_value, units) : step.duration_type === "reps" ? `${step.duration_value} rip` : `${step.duration_value} min`;
  const pace = step.target_pace ? ` · ${formatPaceRange(step.target_pace, units)}/${units}` : "";
  const note = step.note ? ` · ${step.note}` : "";
  return `${duration}${pace}${note}`;
}

/** A new step's starting point, by type. A recovery is born with a slow pace target
 * on purpose: a recovery step with no target is what turns "due minuti di corsa
 * lenta" into two minutes of standing around on the watch. */
function blankStep(type: StepType): EditableStep {
  if (type === "recovery") {
    return {
      _id: newStepId(),
      type,
      duration_type: "time",
      duration_value: 2,
      target_pace: { slower_sec_per_km: 420, faster_sec_per_km: 360 },
    };
  }
  if (type === "rest") {
    return { _id: newStepId(), type, duration_type: "time", duration_value: 2 };
  }
  if (type === "warmup" || type === "cooldown") {
    return { _id: newStepId(), type, duration_type: "time", duration_value: 10 };
  }
  return { _id: newStepId(), type, duration_type: "distance", duration_value: 1 };
}

/** What this form can be editing: a new session, one of the plan, or one inside a draft.
 * A workout that exists only on the watch calendar is first copied into Passo (see
 * `workout/[id]`), then edited like any other session. */
type WorkoutEditorProps =
  | { mode: "create" }
  | { mode: "edit"; sessionId: string }
  | { mode: "draft"; session: TrainingSession; draftKey: string; busy: boolean; onSave: (session: TrainingSession) => Promise<boolean>; onCancel: () => void };

/** What answers «Salva» (a confirmation, a warning, an error) sits above the sticky save
 * bar, often below the fold: bring it into view and give it the focus when it appears. */
function revealNotice(node: HTMLDivElement | null): void {
  node?.scrollIntoView({ block: "center" });
  node?.focus({ preventScroll: true });
}

export function WorkoutEditor(props: WorkoutEditorProps) {
  const { mode } = props;
  const sessionParam = props.mode === "edit" ? props.sessionId : null;

  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = safeReturnHref(searchParams.get("from"), "/week");
  const fromOnboarding = mode === "create" && searchParams.get("from") === "onboarding";
  useMountOnce(mode === "edit" ? `session-edit-${sessionParam}` : "session-new");
  // No `useRequirePlan()` here, deliberately: create mode must work with no plan at
  // all (the whole point of "+" from Settimana is to start one from scratch) --
  // `addSession` below lazily creates an empty plan the first time it's called.
  const { data: plan } = usePlanQuery(mode !== "draft");
  const savePlanSession = useSavePlanSession();
  const removeSession = useRemoveSession();
  const planList = usePlanListQuery();
  const activePrograms = mode === "create" ? (planList.data?.plans ?? []).filter((p) => p.is_active) : [];
  const { isRewritten, until: rewriteUntil } = useIsRewritten();

  const existing =
    mode === "edit" ? (sessionParam != null ? findPlanSession(plan, sessionParam) : null) : props.mode === "draft" ? props.session : null;
  // The id to write to; an old numeric URL resolves to the session's real id here.
  const sessionId = existing?.id ?? sessionParam;
  const [originalDate] = useState(() => mode === "edit" ? existing?.date ?? null : null);

  const editorStorageKey = `passo-editor:${mode}:${sessionParam ?? (props.mode === "draft" ? props.draftKey : "new")}`;
  const [restored] = useState(() => { try { return typeof window !== "undefined" ? JSON.parse(sessionStorage.getItem(editorStorageKey) ?? "null") as { date: string; sport: Sport; priority: "key"|"normal"|"optional"; title: string; description: string; steps: EditableItem[]; poolLength?: string } | null : null; } catch { return null; } });
  const [date, setDate] = useState(restored?.date ?? existing?.date ?? (parseDateKey(searchParams.get("date") ?? "") ? searchParams.get("date")! : currentDayKey()));
  const [sport, setSport] = useState<Sport>(restored?.sport ?? (existing?.sport as Sport) ?? "running");
  const [priority, setPriority] = useState<"key" | "normal" | "optional">(() => restored?.priority ?? (existing?.priority === "key" ? "key" : existing?.priority === "optional" ? "optional" : "normal"));
  const [title, setTitle] = useState(restored?.title ?? existing?.title ?? "");
  const [description, setDescription] = useState(restored?.description ?? existing?.description ?? "");
  const [poolLength, setPoolLength] = useState(restored?.poolLength ?? (existing?.pool_length_m == null ? "" : String(existing.pool_length_m)));
  const [steps, setSteps] = useState<EditableItem[]>(() => restored?.steps ?? toEditable(existing?.steps ?? []));
  const [editingStep, setEditingStep] = useState<EditableStep | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [pendingLeaveHref, setPendingLeaveHref] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<ErrorAdvice | string | null>(null);
  const [scheduleWarning, setScheduleWarning] = useState<MoveWarning | null>(null);
  const [isCheckingSchedule, setIsCheckingSchedule] = useState(false);
  const [planId, setPlanId] = useState<string | null>(null);
  const [needsAck, setNeedsAck] = useState<string[] | null>(null);
  const [attempted, setAttempted] = useState(false);
  const submitting = useRef(false);

  /** Where "×"/"Annulla" go back to: the screen this editor was opened from. */
  const originHref = mode === "edit" ? withReturnTo(`/session/${sessionId}`, returnTo) : fromOnboarding ? "/onboarding" : returnTo;

  const formSnapshot = useMemo(
    () => JSON.stringify({ date, sport, priority, title, description, steps, poolLength }),
    [date, sport, priority, title, description, steps, poolLength]
  );
  const [initialSnapshot] = useState(formSnapshot);
  const leavingAfterSave = useRef(false);
  const dirty = formSnapshot !== initialSnapshot || !!restored;
  useEffect(() => { if (!dirty || leavingAfterSave.current) return; try { sessionStorage.setItem(editorStorageKey, formSnapshot); } catch { /* Form remains usable if storage is unavailable. */ } }, [dirty, editorStorageKey, formSnapshot]);
  function clearEditorDraft() { try { sessionStorage.removeItem(editorStorageKey); } catch {} }

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { if (!leavingAfterSave.current) { event.preventDefault(); event.returnValue = ""; } };
    const onLink = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest("a[href]") as HTMLAnchorElement | null;
      if (anchor && !leavingAfterSave.current) {
        const href = anchor.getAttribute("href");
        if (!href) return;
        event.preventDefault();
        event.stopPropagation();
        setPendingLeaveHref(href);
        setConfirmLeave(true);
      }
    };
    window.addEventListener("beforeunload", beforeUnload); document.addEventListener("click", onLink, true);
    return () => { window.removeEventListener("beforeunload", beforeUnload); document.removeEventListener("click", onLink, true); };
  }, [dirty]);
  function confirmLeaveNow() {
    leavingAfterSave.current = true;
    clearEditorDraft();
    setConfirmLeave(false);
    const targetHref = pendingLeaveHref;
    setPendingLeaveHref(null);
    if (targetHref) router.push(targetHref);
    else if (props.mode === "draft") props.onCancel();
    else router.push(originHref);
  }
  function leaveEditor() {
    if (!dirty) {
      confirmLeaveNow();
      return;
    }
    setPendingLeaveHref(null);
    setConfirmLeave(true);
  }

  if (mode === "edit" && (!plan || !existing)) {
    return (
      <div style={{ padding: 22 }}>
        <p>Sessione non trovata.</p>
      </div>
    );
  }

  const displayError = saveError;
  const isSaving = (props.mode === "draft" && props.busy) || savePlanSession.isPending;
  const titleError = attempted && !title.trim() ? "Dai un titolo all'allenamento." : null;
  // A date field can be cleared, and an empty (or half-typed) day would reach the API as
  // an unparseable date and come back a 422 -- so it gates the save instead.
  const dayIsValid = parseDateKey(date) !== null;
  const poolIsValid = sport !== "swimming" || validPoolLength(poolLength);
  const movedFrom = originalDate && dayIsValid && date !== originalDate ? originalDate : null;

  function plainSteps(): SessionStep[] {
    return stripEditableSteps(steps);
  }

  /** A plan write that would race the generation running now (see `useIsRewritten`). */
  function blockedByGeneration(day: string): boolean {
    if (mode === "draft" || !(isRewritten(day) || (existing?.date != null && isRewritten(existing.date)))) return false;
    setSaveError(`Sto riscrivendo il piano fino a ${formatShortDate(rewriteUntil)}: salva appena ho finito.`);
    return true;
  }

  async function handleSave(skipCheck = false, acknowledge = false) {
    setAttempted(true);
    if (!dayIsValid || !poolIsValid || !title.trim() || submitting.current) return;
    setSaveError(null);
    setNeedsAck(null);
    if (blockedByGeneration(date)) return;
    const priorityBefore = existing?.priority === "key" ? "key" : "normal";
    // The pool and the short version belong to the sport they were written for.
    const sportChanged = !!existing && existing.sport !== sport;
    const session: TrainingSession = {
      ...existing,
      date,
      sport,
      title: title.trim(),
      description: description.trim() || null,
      steps: plainSteps(),
      priority: priority === priorityBefore && existing?.priority ? existing.priority : priority === "key" ? "key" : "flexible",
      min_duration_minutes: existing?.min_duration_minutes ?? null,
      pool_length_m: sport === "swimming" && poolLength.trim() ? Number(poolLength) : null,
      short_variant: sportChanged ? null : existing?.short_variant ?? null,
      is_short_active: sportChanged ? false : existing?.is_short_active ?? false,
      plan_id: existing?.plan_id,
    };

    submitting.current = true;
    try {
      if (!skipCheck && mode !== "draft") {
        setIsCheckingSchedule(true);
        try {
          const check = await evaluateSessionSchedule({
            session_id: mode === "edit" ? sessionId : undefined,
            date,
            sport,
            title: session.title,
            steps: session.steps,
            priority: session.priority,
          });
          if (check.warnings && check.warnings.length > 0) {
            setScheduleWarning(check.warnings[0]);
            return;
          }
        } catch {
          /* the check is advisory: saving decides */
        } finally {
          setIsCheckingSchedule(false);
        }
      }

      if (props.mode === "draft") {
        if (await props.onSave(session)) { clearEditorDraft(); leavingAfterSave.current = true; }
        return;
      }

      const saved = await savePlanSession.mutateAsync({ id: mode === "edit" ? sessionId! : undefined, session, planId: planId ?? undefined, acknowledge: acknowledge || undefined });
      clearEditorDraft();
      leavingAfterSave.current = true;
      if (fromOnboarding) useOnboarding.getState().remember({ finished: true });
      router.push(mode === "edit" ? `${originHref}&saved=1` : withReturnTo(`/session/${saved.id}?saved=1`, returnTo));
    } catch (err) {
      if (err instanceof ApiError && isPlanLimitsConfirmation(err.status, err.message)) setNeedsAck(err.details);
      else setSaveError(describeError(err, "Salvataggio non riuscito. Le modifiche restano nel modulo."));
    } finally {
      submitting.current = false;
    }
  }

  async function handleDelete() {
    if (removeSession.isPending) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaveError(null);
    if (existing?.date != null && blockedByGeneration(existing.date)) return;
    try {
      if (mode === "edit") await removeSession.mutateAsync(sessionId!);
      leavingAfterSave.current = true;
      clearEditorDraft();
      router.push("/week");
    } catch (err) {
      setSaveError(describeError(err, "Non sono riuscito a cancellare l'allenamento."));
    }
  }

  function addStep() {
    setSteps((prev) => [...prev, blankStep("interval")]);
  }

  /** A repeat block starts as the shape it is almost always used for: a work step plus
   * a jogged recovery, four times over. */
  function addBlock() {
    setSteps((prev) => [
      ...prev,
      { _id: newStepId(), reps: 4, steps: [blankStep("interval"), blankStep("recovery")] },
    ]);
  }

  function setBlockReps(blockId: string, reps: number) {
    setSteps((prev) =>
      prev.map((item) =>
        isEditableBlock(item) && item._id === blockId
          ? { ...item, reps: Math.min(MAX_REPS, Math.max(MIN_REPS, reps)) }
          : item
      )
    );
  }

  function addStepToBlock(blockId: string) {
    setSteps((prev) =>
      prev.map((item) =>
        isEditableBlock(item) && item._id === blockId
          ? { ...item, steps: [...item.steps, blankStep("interval")] }
          : item
      )
    );
  }

  /** Removes a step wherever it sits -- top level or inside a block -- and takes an
   * emptied block with it, so the list can never hold a "0 ×" row. */
  function removeStep(stepId: string) {
    setSteps((prev) =>
      prev
        .map((item) =>
          isEditableBlock(item) ? { ...item, steps: item.steps.filter((s) => s._id !== stepId) } : item
        )
        .filter((item) => (isEditableBlock(item) ? item.steps.length > 0 : item._id !== stepId))
    );
  }

  function removeBlock(blockId: string) {
    setSteps((prev) => prev.filter((item) => item._id !== blockId));
  }

  function replaceStep(updated: EditableStep) {
    setSteps((prev) =>
      prev.map((item) => {
        if (isEditableBlock(item)) {
          return { ...item, steps: item.steps.map((s) => (s._id === updated._id ? updated : s)) };
        }
        return item._id === updated._id ? updated : item;
      })
    );
  }

  return (
    <div className="detail stack">
      <div className="detail-head">
        <button data-track="workout-editor.chiudi"
          type="button"
          onClick={leaveEditor}
          className="icon-btn"
          aria-label="Chiudi"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        {mode === "edit" ? (
          <button data-track="workout-editor.elimina-allenamento"
            type="button"
            onClick={handleDelete}
            className="icon-btn"
            aria-label="Elimina allenamento"
            style={{ color: "var(--danger)" }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              <line x1="10" y1="11" x2="10" y2="17" />
              <line x1="14" y1="11" x2="14" y2="17" />
            </svg>
          </button>
        ) : (
          <span style={{ width: 44 }} />
        )}
      </div>

      {confirmLeave && (
        <ConfirmStrip
          label="Uscire senza salvare le modifiche?"
          onCancel={() => {
            setConfirmLeave(false);
            setPendingLeaveHref(null);
          }}
        >
          <p>Hai modifiche non salvate. Vuoi uscire senza salvare?</p>
          <button
            type="button"
            className="btn"
            data-size="sm"
            data-variant="danger"
            data-track="workout-editor.confirm-leave"
            onClick={confirmLeaveNow}
          >
            Esci senza salvare
          </button>
          <button
            data-safe
            data-track="workout-editor.stay"
            type="button"
            className="btn"
            data-size="sm"
            data-variant="quiet"
            onClick={() => {
              setConfirmLeave(false);
              setPendingLeaveHref(null);
            }}
          >
            Resta
          </button>
        </ConfirmStrip>
      )}

      {confirmDelete && (
        <ConfirmStrip label="Elimina allenamento" busy={removeSession.isPending} onCancel={() => setConfirmDelete(false)}>
          <p>Eliminare questo allenamento? Sparisce anche dall&apos;orologio, se è stato inviato.</p>
          <button data-track="workout-editor.handledelete" type="button" onClick={handleDelete} disabled={removeSession.isPending} className="btn" data-size="sm" data-variant="danger">
            Elimina
          </button>
          <button data-safe data-track="workout-editor.setconfirmdelete" type="button" onClick={() => setConfirmDelete(false)} disabled={removeSession.isPending} className="btn" data-size="sm" data-variant="quiet">
            Annulla
          </button>
        </ConfirmStrip>
      )}

      {restored && <div className="notice" data-tone="info" role="status"><p>Modifiche non salvate recuperate da questo dispositivo. Controllale prima di salvare.</p></div>}
      <h1 className="page-title" style={{ fontSize: 28, marginTop: 4 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />
        {mode === "create" ? "Crea allenamento" : "Modifica allenamento"}
      </h1>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {SPORT_CHIPS.map((chip) => {
          const selected = sport === chip.value;
          return (
            <button data-track="workout-editor.setsport"
              key={chip.value}
              type="button"
              onClick={() => setSport(chip.value)}
              className="btn"
              data-size="sm"
              data-variant={selected ? "primary" : undefined}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {mode === "create" && (
        <div className="card stack" style={{ padding: 14, gap: 8 }}>
          <span className="stat-label" style={{ fontWeight: 600 }}>Modelli rapidi</span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {QUICK_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="btn"
                data-size="sm"
                data-track={`workout-editor.preset-${preset.id}`}
                onClick={() => {
                  setSport(preset.sport);
                  setPriority(preset.priority);
                  setTitle(preset.title);
                  setSteps(preset.buildSteps());
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {activePrograms.length > 1 && (
        <ChipGroup
          label="Programma"
          options={activePrograms.map((p) => ({ value: p.id, label: p.name }))}
          value={planId ?? (activePrograms.find((p) => p.id === "default") ?? activePrograms[0]).id}
          onChange={setPlanId}
          track="workout-editor.program"
        />
      )}

      <DayField value={date} onChange={setDate} isValid={dayIsValid} movedFrom={movedFrom} />

      <div className="card stack" style={{ gap: 14 }}>
        <label className="field">
          <span>Titolo</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Nome dell'allenamento"
            style={{ fontSize: 16, fontWeight: 600 }}
            aria-invalid={!!titleError}
            aria-describedby={titleError ? "editor-title-error" : undefined}
            data-track="workout-editor.title"
          />
        </label>
        {titleError && (
          <p id="editor-title-error" role="alert" style={{ color: "var(--danger-ink)", fontSize: 13, margin: 0 }}>
            {titleError}
          </p>
        )}

        <div>
          <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--ink-2)", marginBottom: 8 }}>Priorità</span>
          <div role="group" aria-label="Priorità" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {([{ id: "normal", label: "Normale" }, { id: "key", label: "★ Chiave" }] as const).map((pr) => {
              const selected = (priority === "key") === (pr.id === "key");
              return (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => setPriority(pr.id)}
                  className="btn"
                  data-size="sm"
                  data-variant={selected ? "primary" : undefined}
                  aria-pressed={selected}
                  data-track={`workout-editor.priority-${pr.id}`}
                >
                  {pr.label}
                </button>
              );
            })}
          </div>
        </div>

        {existing?.short_variant && (
          <div style={{ marginTop: 12, padding: "8px 10px", background: "rgba(232, 93, 78, 0.08)", borderRadius: 10, display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--accent-ink)", fontWeight: 600 }}>
              <LightningIcon className="action-symbol" aria-hidden="true" />{existing.is_short_active ? "È in uso la versione breve: qui modifichi quella completa." : `Versione breve presente (${existing.short_variant.steps?.length ?? 0} fasi)`}
            </span>
          </div>
        )}
      </div>

      {sport === "swimming" && <div style={{ marginTop: 14 }}><Field label="Lunghezza vasca (metri, facoltativa)"><input type="number" min="10" max="100" step="any" value={poolLength} onChange={(e) => setPoolLength(e.target.value)} style={selectStyle} data-track="workout-editor.pool-length" /></Field>{!poolIsValid && <p role="alert">Inserisci una lunghezza tra 10 e 100 metri.</p>}</div>}
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginTop: 20 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-2)" }}><ProgramIcon className="action-symbol" aria-hidden="true" />Struttura</span>
        <span style={{ display: "flex", gap: 14 }}>
          <button data-track="workout-editor.addblock" type="button" onClick={addBlock} className="tap-target" style={{ background: "none", border: "none", color: "var(--danger)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            <PlusIcon className="action-symbol" aria-hidden="true" />blocco
          </button>
          <button data-track="workout-editor.addstep" type="button" onClick={addStep} className="tap-target" style={{ background: "none", border: "none", color: "var(--danger)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            <PlusIcon className="action-symbol" aria-hidden="true" />step
          </button>
        </span>
      </div>

      {/* Only the top level is draggable. A block's own steps are reordered by
          rebuilding the block (delete + add), which keeps the drag handling to one
          `Reorder.Group` instead of nesting one inside another. */}
      <Reorder.Group axis="y" values={steps} onReorder={setSteps} style={{ listStyle: "none", margin: "10px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {steps.map((item) =>
          isEditableBlock(item) ? (
            <Reorder.Item
              key={item._id}
              value={item}
              style={{
                background: "var(--surface-sunk)",
                borderRadius: "var(--radius-control)",
                padding: "12px 12px 14px",
                cursor: "grab",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span aria-hidden="true" style={{ opacity: 0.5, fontSize: 14 }}>⠿</span>
                <span style={{ fontSize: 13.5, fontWeight: 600, flex: 1 }}>Ripeti</span>
                <RepsStepper reps={item.reps} onChange={(reps) => setBlockReps(item._id, reps)} />
                <button data-track="workout-editor.elimina-blocco"
                  type="button"
                  onClick={() => removeBlock(item._id)}
                  className="tap-target"
                  aria-label="Elimina blocco"
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: "50%",
                    background: "rgba(0,0,0,0.05)",
                    border: "none",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--ink-3)",
                    cursor: "pointer",
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10, paddingInlineStart: 12, borderInlineStart: "2px solid var(--line)" }}>
                {item.steps.map((step) => (
                  <StepRow key={step._id} step={step} onEdit={() => setEditingStep(step)} onRemove={() => removeStep(step._id)} />
                ))}
                <button data-track="workout-editor.addsteptoblock"
                  type="button"
                  onClick={() => addStepToBlock(item._id)}
                  className="tap-target"
                  style={{ alignSelf: "flex-start", background: "none", border: "none", color: "var(--danger)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: "4px 0" }}
                >
                  + step nel blocco
                </button>
              </div>
            </Reorder.Item>
          ) : (
            <Reorder.Item key={item._id} value={item} style={{ cursor: "grab" }}>
              <StepRow step={item} draggable onEdit={() => setEditingStep(item)} onRemove={() => removeStep(item._id)} />
            </Reorder.Item>
          )
        )}
        {steps.length === 0 && (
          <p className="font-serif-italic" style={{ fontSize: 13, color: "var(--ink-3)", padding: "6px 2px" }}>
            Nessuno step. Aggiungi uno step singolo, o un blocco da ripetere.
          </p>
        )}
      </Reorder.Group>

      <div className="card" style={{ marginTop: 8 }}>
        <label className="field">
          <span>Note libere</span>
          <textarea
            value={description ?? ""}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Note per questa seduta..."
            rows={3}
            className="font-serif-italic"
          />
        </label>
      </div>

      {displayError && (
        <div ref={revealNotice} tabIndex={-1}>
          <ErrorNotice advice={displayError} />
        </div>
      )}

      {needsAck && (
        <div ref={revealNotice} tabIndex={-1} className="notice" data-tone="warn" role="status">
          <div className="stack" style={{ width: "100%", gap: 10 }}>
            <strong>Prima di salvare</strong>
            <ul style={{ margin: 0, paddingLeft: 18 }}>{needsAck.map((item) => <li key={item}>{item}</li>)}</ul>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn" data-size="sm" data-variant="primary" onClick={() => void handleSave(true, true)} data-track="workout-editor.acknowledge">
                Ho capito, salva
              </button>
              <button type="button" className="btn" data-size="sm" onClick={() => setNeedsAck(null)} data-track="workout-editor.acknowledge-cancel">
                Torna al modulo
              </button>
            </div>
          </div>
        </div>
      )}

      {scheduleWarning && (
        <div ref={revealNotice} tabIndex={-1} className="notice" data-tone="warn" role="alert">
          <div className="stack" style={{ width: "100%", gap: 10 }}>
            <strong>⚠️ Attenzione programmazione e recupero</strong>
            <p style={{ margin: 0 }}>{scheduleWarning.message}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn"
                data-size="sm"
                data-variant="primary"
                onClick={() => {
                  setScheduleWarning(null);
                  handleSave(true);
                }}
              >
                Conferma e Salva comunque
              </button>
              <button
                type="button"
                className="btn"
                data-size="sm"
                onClick={() => setScheduleWarning(null)}
              >
                Modifica data o sport
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="editor-save-bar"><p className="ux-muted">{sessionDurationMinutes({ date, sport, title, description, steps: plainSteps() }) != null ? `${Math.round(sessionDurationMinutes({ date, sport, title, description, steps: plainSteps() })!)} min previsti` : "Durata non determinabile"} · {mode === "draft" ? "Cambia solo la bozza. Controllala prima di attivarla." : "Salva nel calendario di Passo. Con Garmin collegato arriva anche lì."}</p>
      <div className="stack" style={{ marginTop: 14, gap: 10 }}>
        <PrimaryButton data-track="workout-editor.handlesave"
          state={!dayIsValid || !poolIsValid ? "disabled" : isSaving || isCheckingSchedule ? "loading" : "idle"}
          onClick={() => void handleSave(false)}
        >
          {!dayIsValid
            ? "Scegli un giorno"
            : !poolIsValid ? "Correggi la lunghezza vasca"
            : mode === "draft" ? "Salva nella bozza" : "Salva allenamento"}
        </PrimaryButton>
        <button data-track="workout-editor.router-push"
          type="button"
          onClick={leaveEditor}
          className="btn"
          data-variant="quiet"
          data-block
        >
          Annulla
        </button>
      </div>

      </div>

      {editingStep && (
        <StepEditorModal
          step={editingStep}
          sport={sport}
          onCancel={() => setEditingStep(null)}
          onSave={(updated) => {
            replaceStep(updated);
            setEditingStep(null);
          }}
        />
      )}
    </div>
  );
}

/** The day the workout is scheduled on -- a field of its own, not a caption.
 *
 * It used to be a bare `<input type="date">` in the header, styled down to 13px grey to
 * sit next to the close and delete icons: on a phone that reads as the screen's date
 * label, not as something you can change. Which day a session falls on is one of the
 * things most often edited (a workout postponed by a day), and on a workout that lives
 * only on Garmin -- with no plan file to re-import -- this field is the *only* way to
 * move it, so it gets the same weight as the title.
 *
 * Both ways in, because they answer different questions: the arrows for "one day later",
 * the field itself for "which Thursday" -- tapping anywhere on the date opens the
 * platform's own date picker, which is why the native input is still here, stretched
 * invisibly over the formatted text rather than replaced by a custom calendar. */
function DayField({
  value,
  onChange,
  isValid,
  movedFrom,
}: {
  value: string;
  onChange: (value: string) => void;
  isValid: boolean;
  movedFrom: string | null;
}) {
  const nudge = (delta: number, label: string) => (
    <button data-track="workout-editor.onchange"
      type="button"
      onClick={() => onChange(shiftDateKey(value, delta))}
      {...dis(!isValid, "form_non_valido")}
      className="tap-target"
      aria-label={label}
      style={{
        background: "var(--surface-sunk)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-pill)",
        width: 32,
        height: 32,
        flex: "none",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "var(--ink)",
        cursor: isValid ? "pointer" : "not-allowed",
        opacity: isValid ? 1 : 0.35,
      }}
    >
      {delta > 0 ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="15 18 9 12 15 6" />
        </svg>
      )}
    </button>
  );

  return (
    <div style={{ background: "var(--surface)", borderRadius: "var(--radius-card)", padding: 16, marginTop: 18 }}>
      <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--ink-2)", marginBottom: 8 }}>
        Giorno
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {nudge(-1, "Un giorno prima")}
        <label style={{ position: "relative", flex: 1, display: "flex", alignItems: "center", justifyContent: "center", minHeight: 44, textAlign: "center", cursor: "pointer" }}>
          <span style={{ fontSize: 17, fontWeight: 600, color: isValid ? "var(--ink)" : "var(--ink-3)" }}>
            {isValid ? capitalize(formatFullDate(value)) : "Scegli un giorno"}
          </span>
          {/* Laid over the text, not next to it: the whole date is the tap target, and
              the native picker is what actually opens. `opacity: 0` rather than
              `visibility/display: none`, which would take the picker with it. */}
          <input
            type="date"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-label="Giorno dell'allenamento"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              opacity: 0,
              border: "none",
              background: "transparent",
              WebkitAppearance: "none",
              appearance: "none",
              cursor: "pointer",
            }}
          />
        </label>
        {nudge(1, "Un giorno dopo")}
      </div>
      {movedFrom && (
        <p className="font-serif-italic" style={{ fontSize: 12.5, color: "var(--ink-3)", margin: "10px 0 0", textAlign: "center" }}>
          Era {formatFullDate(movedFrom)}. Salvando, l&apos;allenamento si sposta.
        </p>
      )}
    </div>
  );
}

/** One step row, identical whether it sits at the top level or inside a block -- the
 * drag handle is the only difference, since a block's steps don't drag. */
function StepRow({
  step,
  draggable = false,
  onEdit,
  onRemove,
}: {
  step: EditableStep;
  draggable?: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const units = useDisplayUnits();
  const isKey = step.type === "interval";
  return (
    <div
      style={{
        background: isKey ? "var(--accent-mark)" : "var(--surface)",
        color: "var(--text)",
        borderRadius: "var(--radius-control)",
        padding: "12px 14px",
        display: "flex",
        alignItems: "center",
        gap: 10,
      }}
    >
      {draggable && <span aria-hidden="true" style={{ opacity: 0.5, fontSize: 14 }}>⠿</span>}
      <span style={{ flex: 1 }}>
        <span style={{ display: "block", fontSize: 13.5, fontWeight: 600 }}>{stepTypeLabel(step.type)}</span>
        <span className="font-mono" style={{ display: "block", fontSize: 12.5, opacity: isKey ? 1 : 0.85, marginTop: 2 }}>{stepSummary(step, units)}</span>
      </span>
      <button data-track="workout-editor.onedit"
        type="button"
        onClick={onEdit}
        className="tap-target"
        aria-label={`Modifica ${stepTypeLabel(step.type).toLowerCase()}`}
        style={{
          width: 28,
          height: 28,
          borderRadius: "50%",
          background: isKey ? "rgba(255,255,255,0.2)" : "var(--surface-sunk)",
          border: isKey ? "none" : "1px solid var(--border-subtle)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "inherit",
          cursor: "pointer",
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
        </svg>
      </button>
      <button data-track="workout-editor.onremove"
        type="button"
        onClick={onRemove}
        className="tap-target"
        aria-label={`Elimina ${stepTypeLabel(step.type).toLowerCase()}`}
        style={{
          width: 28,
          height: 28,
          borderRadius: "50%",
          background: isKey ? "rgba(255,255,255,0.2)" : "var(--surface-sunk)",
          border: isKey ? "none" : "1px solid var(--border-subtle)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "inherit",
          cursor: "pointer",
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}

/** "− 4 × +". A stepper rather than a number field: reps are single digits in
 * practice, and this is the one control on the row that has to work one-handed. */
function RepsStepper({ reps, onChange }: { reps: number; onChange: (reps: number) => void }) {
  const button = (delta: number, label: string, disabled: boolean) => (
    <button data-track="workout-editor.onchange-2"
      type="button"
      onClick={() => onChange(reps + delta)}
      {...dis(disabled, "limite_raggiunto")}
      className="tap-target"
      aria-label={label}
      style={{
        background: "var(--surface)",
        border: "none",
        borderRadius: "var(--radius-pill)",
        width: 30,
        height: 30,
        fontSize: 16,
        lineHeight: 1,
        color: "var(--ink)",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.35 : 1,
      }}
    >
      {delta > 0 ? "+" : "−"}
    </button>
  );
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
      {button(-1, "Una ripetizione in meno", reps <= MIN_REPS)}
      <span className="font-mono" style={{ fontSize: 14, fontWeight: 600, minWidth: 34, textAlign: "center" }}>
        {reps} ×
      </span>
      {button(1, "Una ripetizione in più", reps >= MAX_REPS)}
    </span>
  );
}

function StepEditorModal({
  step,
  sport,
  onSave,
  onCancel,
}: {
  step: EditableStep;
  sport: Sport;
  onSave: (step: EditableStep) => void;
  onCancel: () => void;
}) {
  const isStrength = sport === "calisthenics" || sport === "strength_training";
  const [type, setType] = useState<StepType>(step.type);
  const [durationType, setDurationType] = useState<Step["duration_type"]>(step.duration_type || (isStrength ? "time" : "distance"));
  const units = useDisplayUnits();
  // Null until typed: a distance then shows in the chosen unit and, left alone, keeps the
  // stored kilometres exactly.
  const [typedValue, setDurationValue] = useState<number | null>(null);
  const shownValue = typedValue ?? (durationType === "distance" ? Number(formatDistanceInput(step.duration_value, units)) : step.duration_value);
  const durationValue =
    typedValue == null ? step.duration_value : durationType === "distance" ? Math.round(toKilometers(typedValue, units) * 100000) / 100000 : typedValue;
  const [note, setNote] = useState(step.note ?? "");
  const keys = ["target_power", "target_hr", "target_cadence"] as const;
  type RangeKey = typeof keys[number];
  const initialRanges = Object.fromEntries(keys.map((key) => [key, { low: step[key] ? String(step[key]!.low) : "", high: step[key] ? String(step[key]!.high) : "" }])) as Record<RangeKey, { low: string; high: string }>;
  const [ranges, setRanges] = useState(initialRanges);
  const [exercise, setExercise] = useState(step.exercise ?? "");
  const [stroke, setStroke] = useState(step.stroke ?? "");
  const [equipment, setEquipment] = useState(step.equipment ?? "");
  const visibleRanges: RangeKey[] = sport === "cycling" ? ["target_power", "target_hr", "target_cadence"] : sport === "running" ? ["target_hr", "target_cadence"] : sport === "other" ? [] : ["target_hr"];
  const invalidRanges = visibleRanges.filter((key) => parseTargetRange(ranges[key].low, ranges[key].high) === undefined);

  const [hasPace, setHasPace] = useState(!!step.target_pace);
  // Keep the typed pace in the displayed unit. Workout targets use whole seconds/km.
  const storedSlower = step.target_pace?.slower_sec_per_km ?? 300;
  const storedFaster = step.target_pace?.faster_sec_per_km ?? 280;
  const [typedSlower, setSlowerText] = useState<string | null>(null);
  const [typedFaster, setFasterText] = useState<string | null>(null);
  const slowerText = typedSlower ?? formatPaceMinSec(storedSlower, units);
  const fasterText = typedFaster ?? formatPaceMinSec(storedFaster, units);

  /** Changing the type moves the pace target with it, because the two are not really
   * independent: a recovery without a target is the "two minutes of standing still"
   * this editor exists to avoid, and a target on a standing rest means nothing. */
  function changeType(next: StepType) {
    setType(next);
    if (!isStrength && next === "recovery" && !hasPace) {
      setSlowerText(formatPaceMinSec(420, units));
      setFasterText(formatPaceMinSec(360, units));
      setHasPace(true);
    }
    if (next === "rest") setHasPace(false);
  }

  const parseTargetPace = (value: string) => {
    const pace = parsePaceMinSec(value, units);
    return pace == null ? null : Math.round(pace);
  };
  const slowerSec = typedSlower == null ? storedSlower : parseTargetPace(typedSlower);
  const fasterSec = typedFaster == null ? storedFaster : parseTargetPace(typedFaster);
  const paceError = isStrength || !hasPace
    ? null
    : slowerSec == null || fasterSec == null
      ? `Passo in minuti al ${units === "mi" ? "miglio" : "km"}, tipo ${units === "mi" ? "7:30" : "4:40"}.`
      : slowerSec === fasterSec
        ? "I due estremi devono essere diversi."
        : null;

  const durationError = durationValue > 0 ? null : "Inserisci una durata maggiore di zero.";

  function handleDone() {
    if (paceError || durationError || invalidRanges.length) return;
    const editedRanges = Object.fromEntries(visibleRanges.filter((key) => ranges[key].low !== initialRanges[key].low || ranges[key].high !== initialRanges[key].high).map((key) => [key, parseTargetRange(ranges[key].low, ranges[key].high)]));
    onSave({
      ...step,
      ...editedRanges,
      ...(isStrength && exercise !== (step.exercise ?? "") ? { exercise: exercise.trim() || null } : {}),
      ...(sport === "swimming" && stroke !== (step.stroke ?? "") ? { stroke: stroke || null } : {}),
      ...(sport === "swimming" && equipment !== (step.equipment ?? "") ? { equipment: equipment || null } : {}),
      type,
      duration_type: durationType,
      duration_value: durationValue,
      note: note.trim() || null,
      // Stored slower-bound-first whichever field each was typed in, the same
      // normalisation `parse_target_pace` applies to the plan file.
      target_pace:
        isStrength ? step.target_pace : hasPace && slowerSec != null && fasterSec != null
          ? { slower_sec_per_km: Math.max(slowerSec, fasterSec), faster_sec_per_km: Math.min(slowerSec, fasterSec) }
          : null,
    });
  }

  return (
    <ModalDialog open onClose={onCancel} ariaLabel="Modifica step" variant="sheet" zIndex={40}>
      <div
        style={{
          width: "100%",
          maxHeight: "88dvh",
          overflowY: "auto",
          background: "var(--bg)",
          borderRadius: "24px 24px 0 0",
          padding: "16px 20px calc(28px + env(safe-area-inset-bottom, 0px))",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          boxShadow: "var(--shadow-float)",
        }}
      >
        <div style={{ width: 36, height: 4, borderRadius: 100, background: "var(--line)", margin: "0 auto" }} />
        <p style={{ font: "600 18px var(--font-sans)", margin: 0 }}>Modifica step</p>

        <Field label="Esercizio o nota step (opzionale)">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              sport === "calisthenics"
                ? "Es: Trazioni 4x8, Dip, Piegamenti zavorrati..."
                : sport === "strength_training"
                  ? "Es: Squat 4x6, Panca piana, Plank..."
                  : sport === "cycling"
                    ? "Es: Cadenza 90rpm, Salita 5%..."
                    : "Es: Ritmo maratona, Salita..."
            }
            style={selectStyle}
          />
        </Field>

        <Field label="Tipo">
          <select value={type} onChange={(e) => changeType(e.target.value as StepType)} style={selectStyle}>
            {STEP_TYPES.map((t) => (
              <option key={t} value={t}>
                {stepTypeLabel(t)}
              </option>
            ))}
          </select>
          <p className="font-serif-italic" style={{ fontSize: 12, color: "var(--ink-3)", margin: "6px 0 0" }}>
            {stepTypeHint(type)}
          </p>
        </Field>

        <Field label="Durata">
          <div style={{ display: "flex", gap: 8 }}>
            <select aria-label="Tipo di durata" value={durationType} onChange={(e) => { setDurationValue(shownValue); setDurationType(e.target.value as Step["duration_type"]); }} style={{ ...selectStyle, flex: 1 }}>
              <option value="time">tempo (min)</option>
              {!isStrength && <option value="distance">distanza ({units})</option>}
              {(isStrength || durationType === "reps") && <option value="reps">ripetizioni</option>}
            </select>
            <input
              type="number"
              value={shownValue}
              step="any"
              onChange={(e) => setDurationValue(Number(e.target.value))}
              style={{ ...selectStyle, width: 90 }}
              aria-label="Quantità"
              aria-invalid={!!durationError}
            />
          </div>
          {durationError && (
            <p role="alert" style={{ color: "var(--danger-ink)", fontSize: 12, margin: "6px 0 0" }}>
              {durationError}
            </p>
          )}
        </Field>

        {!isStrength && (
          <>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, minHeight: 44 }}>
              <input type="checkbox" checked={hasPace} onChange={(e) => setHasPace(e.target.checked)} />
              Passo target
            </label>
            {hasPace && (
              <Field label={`Passo (min/${units}, più lento – più veloce)`}>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input
                    value={slowerText}
                    onChange={(e) => setSlowerText(e.target.value)}
                    inputMode="numeric"
                    placeholder={units === "mi" ? "8:00" : "5:00"}
                    aria-label={`Passo più lento, minuti per ${units}`}
                    className="font-mono"
                    style={{ ...selectStyle, flex: 1 }}
                  />
                  <span>–</span>
                  <input
                    value={fasterText}
                    onChange={(e) => setFasterText(e.target.value)}
                    inputMode="numeric"
                    placeholder={units === "mi" ? "7:30" : "4:40"}
                    aria-label={`Passo più veloce, minuti per ${units}`}
                    className="font-mono"
                    style={{ ...selectStyle, flex: 1 }}
                  />
                </div>
                {paceError && (
                  <p role="alert" style={{ color: "var(--danger)", fontSize: 12, margin: "6px 0 0" }}>
                    {paceError}
                  </p>
                )}
              </Field>
            )}
          </>
        )}

        {visibleRanges.map((key) => {
          const label = key === "target_power" ? "Potenza (W)" : key === "target_hr" ? "Frequenza cardiaca (bpm)" : sport === "running" ? "Cadenza (passi/min)" : "Cadenza (rpm)";
          return <div key={key}><span style={{ fontSize: 13, fontWeight: 600 }}>{label} · facoltativa</span><div style={{ display: "flex", gap: 8 }}>
            {(["low", "high"] as const).map((bound) => <label key={bound} style={{ flex: 1, fontSize: 12 }}>{bound === "low" ? "Minimo" : "Massimo"}<input type="number" min="0" step="any" value={ranges[key][bound]} onChange={(e) => setRanges((prev) => ({ ...prev, [key]: { ...prev[key], [bound]: e.target.value } }))} style={selectStyle} aria-label={`${label}, ${bound === "low" ? "minimo" : "massimo"}`} /></label>)}
          </div>{invalidRanges.includes(key) && <p role="alert" style={{ color: "var(--danger)", fontSize: 12 }}>Inserisci due valori positivi, con il minimo inferiore al massimo, oppure lascia entrambi vuoti.</p>}</div>;
        })}
        {isStrength && <Field label="Esercizio (facoltativo)"><select value={exercise} onChange={(e) => setExercise(e.target.value)} style={selectStyle} data-track="workout-editor.exercise"><option value="">Non specificato</option>{step.exercise && !EXERCISE_OPTIONS.some(([value]) => value === step.exercise) && <option value={step.exercise}>Esercizio importato</option>}{EXERCISE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>}
        {sport === "swimming" && <>
          <Field label="Stile (facoltativo)"><select value={stroke} onChange={(e) => setStroke(e.target.value)} style={selectStyle}><option value="">Non specificato</option>{[["any_stroke", "A scelta"], ["backstroke", "Dorso"], ["breaststroke", "Rana"], ["drill", "Tecnica"], ["fly", "Farfalla"], ["free", "Stile libero"], ["individual_medley", "Misti"], ["mixed", "Misto"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          <Field label="Attrezzatura (facoltativa)"><select value={equipment} onChange={(e) => setEquipment(e.target.value)} style={selectStyle}><option value="">Non specificata</option>{[["fins", "Pinne"], ["kickboard", "Tavoletta"], ["paddles", "Palette"], ["pull_buoy", "Pull buoy"], ["snorkel", "Boccaglio"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        </>}

        <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
          <button data-track="workout-editor.handledone"
            type="button"
            onClick={handleDone}
            {...dis(!!paceError || !!durationError || invalidRanges.length > 0, "target_non_valido")}
            className="tap-target"
            style={{ flex: 1, background: "var(--ink)", color: "var(--bg)", border: "none", borderRadius: "var(--radius-pill)", padding: "12px 0", fontSize: 14, fontWeight: 600, cursor: paceError || durationError || invalidRanges.length ? "not-allowed" : "pointer", opacity: paceError || durationError || invalidRanges.length ? 0.45 : 1 }}
          >
            Fatto
          </button>
          <button data-track="workout-editor.oncancel" type="button" onClick={onCancel} className="tap-target" style={{ flex: 1, background: "var(--surface-sunk)", border: "none", borderRadius: "var(--radius-pill)", padding: "12px 0", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
            Annulla
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}

const selectStyle: React.CSSProperties = {
  width: "100%",
  border: "1.5px solid var(--line)",
  borderRadius: 10,
  background: "var(--surface)",
  fontSize: 14,
  padding: "8px 10px",
  minHeight: 44,
  boxSizing: "border-box",
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "block" }}>
      <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--ink-2)", marginBottom: 6 }}>{label}</span>
      {children}
    </label>
  );
}
