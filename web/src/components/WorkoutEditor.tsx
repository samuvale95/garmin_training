"use client";
import { ProgramIcon, PlusIcon, LightningIcon } from "@/components/Icons";
import { PencilIcon as ScreenSymbol } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Reorder } from "framer-motion";
import { PrimaryButton } from "@/components/motion/primitives";
import { useMountOnce } from "@/lib/motion";
import { checkMoveAfterwards, evaluateSessionSchedule } from "@/lib/moveWarnings";
import { findPlanSession, useSavePlanSession, useIsRewritten, useApplyDeletion, useInvalidateCalendarData, usePlanQuery, useRemoveSession, useStartSync, useSyncJobStatus, useWorkoutsForDate } from "@/lib/queries";
import { safeReturnHref, withReturnTo } from "@/lib/navigation";
import { ApiError } from "@/lib/apiClient";
import { normalizeTitle, sessionDurationMinutes, parseDateKey, shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import { capitalize, formatFullDate, formatPaceMinSec, formatShortDate, formatPaceRange, parsePaceMinSec, stepTypeHint, stepTypeLabel } from "@/lib/format";
import { isRepeatBlock } from "@/lib/types";
import { parseTargetRange, stripEditableSteps, validPoolLength } from "@/lib/workoutEditorSteps";
import type { MoveWarning, ScheduledWorkout, SessionStep, Sport, Step, StepType, TrainingSession } from "@/lib/types";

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

function stepSummary(step: Step): string {
  const duration = step.duration_type === "distance" ? `${step.duration_value} km` : step.duration_type === "reps" ? `${step.duration_value} rip` : `${step.duration_value} min`;
  const pace = step.target_pace ? ` · ${formatPaceRange(step.target_pace)}/km` : "";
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

/** The three things this form can be editing.
 *
 * `edit` is a session of the *local plan*, which may or may not also exist on the Garmin
 * calendar (found by (date, title) below). `garmin` is the opposite case: a workout that
 * only ever existed on the calendar -- opened from `/workout/[id]`, with no plan behind
 * it -- whose identity is already known, and whose contents Garmin itself supplied. The
 * local plan is left untouched in that mode: this workout is not part of it. */
type WorkoutEditorProps =
  | { mode: "create" }
  | { mode: "edit"; sessionId: string }
  | { mode: "garmin"; workout: ScheduledWorkout; session: TrainingSession }
  | { mode: "draft"; session: TrainingSession; draftKey: string; busy: boolean; onSave: (session: TrainingSession) => Promise<boolean>; onCancel: () => void };

export function WorkoutEditor(props: WorkoutEditorProps) {
  const { mode } = props;
  const sessionParam = props.mode === "edit" ? props.sessionId : null;
  const garminWorkout = props.mode === "garmin" ? props.workout : null;
  const garminSession = props.mode === "garmin" ? props.session : null;

  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = safeReturnHref(searchParams.get("from"), "/week");
  const animate = useMountOnce(
    mode === "edit"
      ? `session-edit-${sessionParam}`
      : mode === "garmin"
        ? `workout-edit-${garminWorkout!.scheduled_workout_id}`
        : "session-new"
  );
  // No `useRequirePlan()` here, deliberately: create mode must work with no plan at
  // all (the whole point of "+" from Settimana is to start one from scratch) --
  // `addSession` below lazily creates an empty plan the first time it's called.
  const { data: plan } = usePlanQuery(mode !== "draft");
  const savePlanSession = useSavePlanSession();
  const removeSession = useRemoveSession();
  const invalidateCalendar = useInvalidateCalendarData();
  const { isRewritten, until: rewriteUntil } = useIsRewritten();

  const existing =
    mode === "edit" ? (sessionParam != null ? findPlanSession(plan, sessionParam) : null) : props.mode === "draft" ? props.session : garminSession;
  // The id to write to; an old numeric URL resolves to the session's real id here.
  const sessionId = existing?.id ?? sessionParam;
  // Captured once, at mount: the (date, title) Garmin actually knows this session by,
  // so editing the title/date in this form doesn't break the calendar lookup below.
  // Only needed in `edit` mode -- in `garmin` mode the calendar entry is handed in.
  const [originalKey] = useState(() =>
    mode === "edit" && existing ? { date: existing.date, title: existing.title } : null
  );
  /** The day this workout is scheduled on *now*, before anything typed in this form --
   * null in create mode, where there is nothing to move.
   *
   * Editing the day is a move, not a content edit: Garmin schedules a workout on a date,
   * so saving a different one has to delete the old calendar entry and re-schedule it
   * (`GarminSync.replace_session`), which is exactly what the `changed` branch of
   * `handleSave` already asks for. Nothing extra is needed on the wire -- only that the
   * identity below keeps pointing at the *old* day while the form holds the new one. */
  const originalDate = mode === "garmin" ? garminWorkout!.date : originalKey?.date ?? null;

  const editorStorageKey = `passo-editor:${mode}:${sessionParam ?? garminWorkout?.scheduled_workout_id ?? (props.mode === "draft" ? props.draftKey : "new")}`;
  const [restored] = useState(() => { try { return typeof window !== "undefined" ? JSON.parse(sessionStorage.getItem(editorStorageKey) ?? "null") as { date: string; sport: Sport; priority: "key"|"normal"|"optional"; title: string; description: string; steps: EditableItem[]; poolLength?: string } | null : null; } catch { return null; } });
  const [date, setDate] = useState(restored?.date ?? existing?.date ?? (parseDateKey(searchParams.get("date") ?? "") ? searchParams.get("date")! : toDateKey(new Date())));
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
  const [saveError, setSaveError] = useState<string | null>(null);
  const [scheduleWarning, setScheduleWarning] = useState<MoveWarning | null>(null);
  const [isCheckingSchedule, setIsCheckingSchedule] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);

  /** Where "×"/"Annulla" go back to: the screen this editor was opened from. */
  const originHref =
    mode === "edit"
      ? withReturnTo(`/session/${sessionId}`, returnTo)
      : mode === "garmin"
        ? withReturnTo(`/workout/${garminWorkout!.scheduled_workout_id}?date=${garminWorkout!.date}`, returnTo)
        : returnTo;
  /** Where a *successful* save lands. Not `originHref` in `garmin` mode: a replace on
   * Garmin is a delete plus a create (see `GarminSync.replace_session`), so the id in
   * that route no longer exists once the job is done.
   *
   * The day travels along, because it may not be the day we came from: a workout moved
   * to another week would otherwise land on *this* week, where it is now correctly
   * absent -- indistinguishable, on screen, from having deleted it. */
  const successHref = mode === "edit" ? originHref : `/week?date=${date}`;

  // Read out of the cached week the editor was opened from, so this lookup is normally
  // already answered by the time the form appears.
  const workoutsQuery = useWorkoutsForDate(originalKey?.date ?? "", mode === "edit" && !!originalKey);
  const originalWorkout: ScheduledWorkout | undefined =
    garminWorkout ??
    (originalKey
      ? workoutsQuery.workouts.find((w) => normalizeTitle(w.title) === normalizeTitle(originalKey.title))
      : undefined);
  /** Whether we yet know if this session already exists on the Garmin calendar.
   *
   * This gates saving, and it must: `handleSave` picks "replace the existing workout" vs
   * "create a new one" from `originalWorkout`, so saving before the lookup resolved took
   * the create branch and left a *duplicate* workout on the calendar. Never in doubt in
   * `garmin` mode, where the calendar entry is what the editor was opened on. */
  // Not on placeholder data either: that is the *previous* week's answer, kept on screen
  // while this one loads, and a session looked up in it would never be found.
  const calendarIdentityKnown =
    mode !== "garmin" || !!garminWorkout;
  // The lookup failed (timeout, Garmin down): without this the button sat on "Leggo il
  // calendario…" for good -- queries don't retry on their own -- and saving was impossible.
  const calendarLookupFailed = !calendarIdentityKnown && workoutsQuery.isError && !workoutsQuery.isFetching;

  const startSync = useStartSync();
  const syncStatus = useSyncJobStatus(jobId);
  const applyDeletion = useApplyDeletion();

  // Job outcome is derived at render time, not written into state from an effect --
  // the query's own polling (`useSyncJobStatus`) is already the single source of
  // truth for job progress, so there is nothing here to synchronize into local state.
  const jobItem = syncStatus.data?.items[0];
  const jobFailedMessage =
    syncStatus.data?.status === "failed"
      ? syncStatus.data.failure ?? "Scrittura su Garmin non riuscita. Riprova."
      : syncStatus.data?.status === "done" && jobItem?.status === "failed"
        ? jobItem.error ?? "Scrittura su Garmin non riuscita. Riprova."
        : null;
  const jobSucceeded = syncStatus.data?.status === "done" && jobItem?.status !== "failed";

  // Navigation is the one genuine side effect here (not React state), so it stays in
  // an effect: once the job settles successfully, leave for the origin screen. The
  // calendar it just wrote to is dropped from the client cache on the way out --
  // otherwise the week we land on would keep showing the pre-edit workout for the rest
  // of its stale time (the backend has already dropped its own copy, see `jobs.py`).
  useEffect(() => {
    if (jobId && jobSucceeded) {
      invalidateCalendar();
      router.push(successHref);
    }
  }, [jobId, jobSucceeded, successHref, router, invalidateCalendar]);

  const formSnapshot = JSON.stringify({ date, sport, priority, title, description, steps, poolLength });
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

  const displayError = saveError ?? jobFailedMessage;
  const isSaving = (props.mode === "draft" && props.busy) || savePlanSession.isPending || startSync.isPending || (!!jobId && !jobFailedMessage && !jobSucceeded);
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
    if (mode === "garmin" || mode === "draft" || !(isRewritten(day) || (existing?.date != null && isRewritten(existing.date)))) return false;
    setSaveError(`Sto riscrivendo il piano fino a ${formatShortDate(rewriteUntil)}: salva appena ho finito.`);
    return true;
  }

  async function handleSave(skipCheck = false) {
    if (!dayIsValid || !poolIsValid) return;
    setSaveError(null);
    if (blockedByGeneration(date)) return;
    const session: TrainingSession = {
      ...existing,
      date,
      sport,
      title: title.trim() || "Allenamento",
      description: description.trim() || null,
      steps: plainSteps(),
      priority: priority === (existing?.priority === "key" ? "key" : existing?.priority === "optional" ? "optional" : "normal") ? existing?.priority : priority === "normal" ? "flexible" : priority,
      min_duration_minutes: existing?.min_duration_minutes ?? null,
      pool_length_m: sport === "swimming" && poolLength !== (existing?.pool_length_m == null ? "" : String(existing.pool_length_m)) ? (poolLength.trim() ? Number(poolLength) : null) : existing?.pool_length_m,
      short_variant: existing?.short_variant ?? null,
      is_short_active: existing?.is_short_active ?? false,
      plan_id: existing?.plan_id,
    };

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
        setIsCheckingSchedule(false);
        if (check.warnings && check.warnings.length > 0) {
          setScheduleWarning(check.warnings[0]);
          return;
        }
      } catch {
        setIsCheckingSchedule(false);
      }
    }

    if (props.mode === "draft") {
      if (await props.onSave(session)) { clearEditorDraft(); leavingAfterSave.current = true; }
      return;
    }

    if (mode !== "garmin") {
      try {
        const saved = await savePlanSession.mutateAsync({ id: mode === "edit" ? sessionId! : undefined, session });
        clearEditorDraft();
        leavingAfterSave.current = true;
        router.push(mode === "edit" ? `${originHref}&saved=1` : withReturnTo(`/session/${saved.id}?saved=1`, returnTo));
      } catch (err) { setSaveError(err instanceof Error ? err.message : "Salvataggio non riuscito. Le modifiche restano nel modulo."); }
      return;
    }

    try {
      const payload = originalWorkout
        ? {
            to_create: [],
            changed: [
              {
                session,
                scheduled_workout_id: originalWorkout.scheduled_workout_id,
                workout_id: originalWorkout.workout_id,
                workout_date: originalWorkout.date,
                workout_sport: originalWorkout.sport,
                workout_title: originalWorkout.title,
              },
            ],
          }
        : { to_create: [session], changed: [] };
      const { job_id } = await startSync.mutateAsync(payload);
      setJobId(job_id);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Qualcosa non ha funzionato. Riprova.");
    }
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaveError(null);
    if (existing?.date != null && blockedByGeneration(existing.date)) return;
    try {
      if (originalWorkout) {
        await applyDeletion.mutateAsync([originalWorkout]);
      }
      if (mode === "edit") removeSession(sessionId!);
      router.push("/week");
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Non sono riuscito a cancellare l'allenamento.");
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
    <div style={{ minHeight: "100dvh", background: "var(--crema)", padding: "22px 20px 40px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <button data-track="workout-editor.chiudi"
          type="button"
          onClick={leaveEditor}
          className="tap-target"
          aria-label="Chiudi"
          style={{
            width: 36,
            height: 36,
            borderRadius: "50%",
            background: "var(--sabbia-chip)",
            border: "1px solid var(--border-airbnb)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--inchiostro)",
            cursor: "pointer",
            boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        {mode !== "create" && mode !== "draft" ? (
          <button data-track="workout-editor.elimina-allenamento"
            type="button"
            onClick={handleDelete}
            className="tap-target"
            aria-label="Elimina allenamento"
            style={{
              width: 36,
              height: 36,
              borderRadius: "50%",
              background: "var(--sabbia-chip)",
              border: "1px solid var(--border-airbnb)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--rosso-forte)",
              cursor: "pointer",
              boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              <line x1="10" y1="11" x2="10" y2="17" />
              <line x1="14" y1="11" x2="14" y2="17" />
            </svg>
          </button>
        ) : (
          <span style={{ width: 36 }} />
        )}
      </div>

      {confirmLeave && (
        <div className="confirm-strip" role="alertdialog" aria-label="Uscire senza salvare le modifiche?" style={{ marginTop: 14 }}>
          <span>Hai modifiche non salvate. Vuoi uscire senza salvare?</span>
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
        </div>
      )}

      {confirmDelete && (
        <div style={{ background: "var(--rosa-avviso)", border: "1px solid rgba(224, 75, 59, 0.25)", borderRadius: "var(--radius-card)", padding: 14, marginTop: 14, display: "flex", alignItems: "center", gap: 10 }}>
          <p style={{ fontSize: 13, color: "var(--rosso-testo)", fontWeight: 500, margin: 0, flex: 1 }}>
            {mode === "garmin"
              ? "Eliminare questo allenamento dal calendario Garmin?"
              : "Eliminare questo allenamento dal piano e dal calendario Garmin?"}
          </p>
          <button data-track="workout-editor.handledelete" type="button" onClick={handleDelete} className="tap-target" style={{ background: "var(--rosso-forte)", color: "#fff", border: "none", borderRadius: "var(--radius-pill)", padding: "8px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
            Elimina
          </button>
          <button data-track="workout-editor.setconfirmdelete" type="button" onClick={() => setConfirmDelete(false)} className="tap-target" style={{ background: "none", border: "none", fontSize: 12, color: "var(--inchiostro-50)", cursor: "pointer" }}>
            Annulla
          </button>
        </div>
      )}

      {restored && <p className="ux-notice" role="status">Modifiche non salvate recuperate da questo dispositivo. Controllale prima di salvare.</p>}
      <h1 style={{ fontSize: 28, fontWeight: 700, color: "var(--inchiostro)", letterSpacing: "-0.03em", marginTop: 18, marginBottom: 0 }}><ScreenSymbol className="heading-symbol" aria-hidden="true" />
        {mode === "create" ? "Crea allenamento" : "Modifica allenamento"}
      </h1>

      <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
        {SPORT_CHIPS.map((chip) => {
          const selected = sport === chip.value;
          return (
            <button data-track="workout-editor.setsport"
              key={chip.value}
              type="button"
              onClick={() => setSport(chip.value)}
              className="tap-target"
              style={{
                border: "none",
                borderRadius: "var(--radius-pill)",
                padding: "9px 16px",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                background: selected ? "var(--corallo)" : "var(--sabbia-chip)",
                color: selected ? "var(--corallo-testo)" : "var(--inchiostro-70)",
              }}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      <DayField
        value={date}
        onChange={setDate}
        isValid={dayIsValid}
        movedFrom={movedFrom}
        // In `garmin` mode there is no local plan behind this workout: the calendar is
        // the only place the move happens, and saying so is the whole point of the
        // screen the user reached from "dal calendario Garmin".
        onlyOnGarmin={mode === "garmin"}
      />

      <div style={{ background: "var(--crema-card)", borderRadius: "var(--radius-card)", padding: 16, marginTop: 14 }}>
        <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--inchiostro-70)", marginBottom: 8 }}>
          Titolo
        </span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Nome dell'allenamento"
          style={{ width: "100%", border: "none", borderBottom: "1.5px solid var(--sabbia-bordo)", background: "transparent", fontSize: 17, fontWeight: 600, padding: "4px 0 8px" }}
        />

        <div style={{ marginTop: 14 }}>
          <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--inchiostro-70)", marginBottom: 6 }}>
            Priorità sessione
          </span>
          <div style={{ display: "flex", gap: 6 }}>
            {[
              { id: "normal", label: "Normale" },
              { id: "key", label: "★ Chiave / Fondamentale" },
              { id: "optional", label: "Opzionale" },
            ].map((pr) => {
              const active = priority === pr.id;
              return (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => setPriority(pr.id as "key" | "normal" | "optional")}
                  style={{
                    fontSize: 12,
                    padding: "5px 10px",
                    borderRadius: "var(--radius-pill)",
                    border: active ? "1.5px solid var(--inchiostro)" : "1px solid var(--sabbia-bordo)",
                    background: active ? "var(--inchiostro)" : "var(--crema)",
                    color: active ? "var(--crema)" : "var(--inchiostro-70)",
                    fontWeight: active ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  {pr.label}
                </button>
              );
            })}
          </div>
        </div>

        {existing?.short_variant && (
          <div style={{ marginTop: 12, padding: "8px 10px", background: "rgba(232, 93, 78, 0.08)", borderRadius: 10, display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--corallo-testo)", fontWeight: 600 }}>
              <LightningIcon className="action-symbol" aria-hidden="true" />Variante salva-tempo presente ({existing.short_variant.steps?.length ?? 0} step)
            </span>
          </div>
        )}
      </div>

      {sport === "swimming" && <div style={{ marginTop: 14 }}><Field label="Lunghezza vasca (metri, facoltativa)"><input type="number" min="10" max="100" step="any" value={poolLength} onChange={(e) => setPoolLength(e.target.value)} style={selectStyle} data-track="workout-editor.pool-length" /></Field>{!poolIsValid && <p role="alert">Inserisci una lunghezza tra 10 e 100 metri.</p>}</div>}
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginTop: 20 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "var(--inchiostro-70)" }}><ProgramIcon className="action-symbol" aria-hidden="true" />Struttura</span>
        <span style={{ display: "flex", gap: 14 }}>
          <button data-track="workout-editor.addblock" type="button" onClick={addBlock} className="tap-target" style={{ background: "none", border: "none", color: "var(--rosso-avviso)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            <PlusIcon className="action-symbol" aria-hidden="true" />blocco
          </button>
          <button data-track="workout-editor.addstep" type="button" onClick={addStep} className="tap-target" style={{ background: "none", border: "none", color: "var(--rosso-avviso)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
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
                background: "var(--sabbia-chip)",
                borderRadius: "var(--radius-row)",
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
                    color: "var(--inchiostro-50)",
                    cursor: "pointer",
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10, paddingLeft: 12, borderLeft: "2px solid var(--sabbia-bordo)" }}>
                {item.steps.map((step) => (
                  <StepRow key={step._id} step={step} onEdit={() => setEditingStep(step)} onRemove={() => removeStep(step._id)} />
                ))}
                <button data-track="workout-editor.addsteptoblock"
                  type="button"
                  onClick={() => addStepToBlock(item._id)}
                  className="tap-target"
                  style={{ alignSelf: "flex-start", background: "none", border: "none", color: "var(--rosso-avviso)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: "4px 0" }}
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
          <p className="font-serif-italic" style={{ fontSize: 13, color: "var(--inchiostro-50)", padding: "6px 2px" }}>
            Nessuno step. Aggiungi uno step singolo, o un blocco da ripetere.
          </p>
        )}
      </Reorder.Group>

      <div style={{ marginTop: 20 }}>
        <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--inchiostro-70)", marginBottom: 8 }}>
          Note libere
        </span>
        <textarea
          value={description ?? ""}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Note per questa seduta..."
          rows={3}
          className="font-serif-italic"
          style={{ width: "100%", border: "none", background: "var(--crema-card)", borderRadius: "var(--radius-card)", padding: 14, fontSize: 14, resize: "vertical", boxSizing: "border-box" }}
        />
      </div>

      {displayError && (
        <p style={{ color: "var(--rosso-forte)", fontSize: 13, marginTop: 16 }} role="alert">
          {displayError}
        </p>
      )}

      {scheduleWarning && (
        <div
          style={{
            background: "rgba(232, 93, 78, 0.12)",
            border: "1.5px solid var(--corallo, #E85D4E)",
            borderRadius: "var(--radius-card)",
            padding: "14px 16px",
            marginTop: 16,
          }}
          role="alert"
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--corallo-testo, #C0392B)", fontWeight: 700, fontSize: 14, marginBottom: 6 }}>
            <span>⚠️ Attenzione programmazione e recupero</span>
          </div>
          <p style={{ margin: "0 0 12px", fontSize: 13, lineHeight: 1.45, color: "var(--inchiostro)" }}>
            {scheduleWarning.message}
          </p>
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
              data-variant="secondary"
              onClick={() => setScheduleWarning(null)}
            >
              Modifica data o sport
            </button>
          </div>
        </div>
      )}

      <div className="editor-save-bar"><p className="ux-muted">{sessionDurationMinutes({ date, sport, title, description, steps: plainSteps() }) != null ? `${Math.round(sessionDurationMinutes({ date, sport, title, description, steps: plainSteps() })!)} min previsti` : "Durata non determinabile"} · {mode === "draft" ? "Salva solo nella bozza; esegui una nuova verifica prima di attivarla." : mode === "garmin" ? "Il salvataggio modifica il calendario Garmin Connect. L’orologio si sincronizza separatamente." : "Salva in Passo; l’invio a Garmin Connect parte automaticamente. L’orologio si sincronizza separatamente."}</p>
      <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
        <PrimaryButton data-track="workout-editor.handlesave"
          state={
            !dayIsValid || !poolIsValid ? "disabled" : calendarLookupFailed ? "idle" : isSaving || isCheckingSchedule || !calendarIdentityKnown ? "loading" : "idle"
          }
          onClick={calendarLookupFailed ? () => void workoutsQuery.refetch() : () => handleSave(false)}
        >
          {!dayIsValid
            ? "Scegli un giorno"
            : !poolIsValid ? "Correggi la lunghezza vasca"
            : calendarLookupFailed
              ? "Calendario non raggiungibile · Riprova"
              : !calendarIdentityKnown
              ? "Leggo il calendario…"
              : mode === "draft" ? "Salva nella bozza" : mode === "garmin" ? "Salva e invia a Garmin" : "Salva allenamento"}
        </PrimaryButton>
        <button data-track="workout-editor.router-push"
          type="button"
          onClick={leaveEditor}
          className="tap-target"
          style={{ background: "none", border: "none", color: "var(--inchiostro-50)", fontSize: 13, cursor: "pointer" }}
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
  onlyOnGarmin,
}: {
  value: string;
  onChange: (value: string) => void;
  isValid: boolean;
  movedFrom: string | null;
  onlyOnGarmin: boolean;
}) {
  const nudge = (delta: number, label: string) => (
    <button data-track="workout-editor.onchange"
      type="button"
      onClick={() => onChange(shiftDateKey(value, delta))}
      {...dis(!isValid, "form_non_valido")}
      className="tap-target"
      aria-label={label}
      style={{
        background: "var(--sabbia-chip)",
        border: "1px solid var(--border-airbnb)",
        borderRadius: "var(--radius-pill)",
        width: 32,
        height: 32,
        flex: "none",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "var(--inchiostro)",
        cursor: isValid ? "pointer" : "not-allowed",
        opacity: isValid ? 1 : 0.35,
      }}
    >
      {delta > 0 ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="15 18 9 12 15 6" />
        </svg>
      )}
    </button>
  );

  return (
    <div style={{ background: "var(--crema-card)", borderRadius: "var(--radius-card)", padding: 16, marginTop: 18 }}>
      <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--inchiostro-70)", marginBottom: 8 }}>
        Giorno
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {nudge(-1, "Un giorno prima")}
        <label style={{ position: "relative", flex: 1, display: "block", textAlign: "center", cursor: "pointer" }}>
          <span style={{ fontSize: 17, fontWeight: 600, color: isValid ? "var(--inchiostro)" : "var(--inchiostro-50)" }}>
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
        <p className="font-serif-italic" style={{ fontSize: 12.5, color: "var(--inchiostro-50)", margin: "10px 0 0", textAlign: "center" }}>
          Era {formatFullDate(movedFrom)}. Salvando, l&apos;allenamento si sposta
          {onlyOnGarmin ? " sul calendario Garmin." : " anche sul calendario Garmin."}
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
  const isKey = step.type === "interval";
  return (
    <div
      style={{
        background: isKey ? "var(--corallo)" : "var(--crema-card)",
        color: isKey ? "var(--corallo-testo)" : "var(--inchiostro)",
        borderRadius: "var(--radius-row)",
        padding: "12px 14px",
        display: "flex",
        alignItems: "center",
        gap: 10,
      }}
    >
      {draggable && <span aria-hidden="true" style={{ opacity: 0.5, fontSize: 14 }}>⠿</span>}
      <span style={{ flex: 1 }}>
        <span style={{ display: "block", fontSize: 13.5, fontWeight: 600 }}>{stepTypeLabel(step.type)}</span>
        <span className="font-mono" style={{ display: "block", fontSize: 12.5, opacity: 0.8, marginTop: 2 }}>{stepSummary(step)}</span>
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
          background: isKey ? "rgba(255,255,255,0.2)" : "var(--sabbia-chip)",
          border: isKey ? "none" : "1px solid var(--border-airbnb)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "inherit",
          cursor: "pointer",
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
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
          background: isKey ? "rgba(255,255,255,0.2)" : "var(--sabbia-chip)",
          border: isKey ? "none" : "1px solid var(--border-airbnb)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "inherit",
          cursor: "pointer",
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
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
        background: "var(--crema-card)",
        border: "none",
        borderRadius: "var(--radius-pill)",
        width: 30,
        height: 30,
        fontSize: 16,
        lineHeight: 1,
        color: "var(--inchiostro)",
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
  const [durationValue, setDurationValue] = useState(step.duration_value);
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
  // Pace is typed -- and only ever typed -- as minutes per km ("4:40"), the same unit
  // the plan file and every other screen use. It lives in state as the raw text so a
  // half-typed "4:" isn't rounded into something else under the cursor; the seconds/km
  // the API wants are derived below, once, at save time.
  const [slowerText, setSlowerText] = useState(formatPaceMinSec(step.target_pace?.slower_sec_per_km ?? 300));
  const [fasterText, setFasterText] = useState(formatPaceMinSec(step.target_pace?.faster_sec_per_km ?? 280));

  /** Changing the type moves the pace target with it, because the two are not really
   * independent: a recovery without a target is the "two minutes of standing still"
   * this editor exists to avoid, and a target on a standing rest means nothing. */
  function changeType(next: StepType) {
    setType(next);
    if (!isStrength && next === "recovery" && !hasPace) {
      setSlowerText(formatPaceMinSec(420));
      setFasterText(formatPaceMinSec(360));
      setHasPace(true);
    }
    if (next === "rest") setHasPace(false);
  }

  const slowerSec = parsePaceMinSec(slowerText);
  const fasterSec = parsePaceMinSec(fasterText);
  const paceError = isStrength || !hasPace
    ? null
    : slowerSec == null || fasterSec == null
      ? "Passo in minuti al km, tipo 4:40."
      : slowerSec === fasterSec
        ? "I due estremi devono essere diversi."
        : null;

  function handleDone() {
    if (paceError || invalidRanges.length) return;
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
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(28,26,22,.45)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "flex-end",
        zIndex: 40,
      }}
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxHeight: "88dvh",
          overflowY: "auto",
          background: "var(--crema)",
          borderRadius: "24px 24px 0 0",
          padding: "16px 20px calc(28px + env(safe-area-inset-bottom, 0px))",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          boxShadow: "var(--shadow-airbnb-floating)",
        }}
      >
        <div style={{ width: 36, height: 4, borderRadius: 100, background: "var(--sabbia-bordo)", margin: "0 auto" }} />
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
          <p className="font-serif-italic" style={{ fontSize: 12, color: "var(--inchiostro-50)", margin: "6px 0 0" }}>
            {stepTypeHint(type)}
          </p>
        </Field>

        <Field label="Durata">
          <div style={{ display: "flex", gap: 8 }}>
            <select value={durationType} onChange={(e) => setDurationType(e.target.value as Step["duration_type"])} style={{ ...selectStyle, flex: 1 }}>
              <option value="time">tempo (min)</option>
              {!isStrength && <option value="distance">distanza (km)</option>}
              {(isStrength || durationType === "reps") && <option value="reps">ripetizioni</option>}
            </select>
            <input
              type="number"
              value={durationValue}
              onChange={(e) => setDurationValue(Number(e.target.value))}
              style={{ ...selectStyle, width: 90 }}
            />
          </div>
        </Field>

        {!isStrength && (
          <>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={hasPace} onChange={(e) => setHasPace(e.target.checked)} />
              Passo target
            </label>
            {hasPace && (
              <Field label="Passo (min/km, più lento – più veloce)">
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input
                    value={slowerText}
                    onChange={(e) => setSlowerText(e.target.value)}
                    inputMode="numeric"
                    placeholder="5:00"
                    aria-label="Passo più lento, minuti al km"
                    className="font-mono"
                    style={{ ...selectStyle, flex: 1 }}
                  />
                  <span>–</span>
                  <input
                    value={fasterText}
                    onChange={(e) => setFasterText(e.target.value)}
                    inputMode="numeric"
                    placeholder="4:40"
                    aria-label="Passo più veloce, minuti al km"
                    className="font-mono"
                    style={{ ...selectStyle, flex: 1 }}
                  />
                </div>
                {paceError && (
                  <p role="alert" style={{ color: "var(--rosso-forte)", fontSize: 12, margin: "6px 0 0" }}>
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
          </div>{invalidRanges.includes(key) && <p role="alert" style={{ color: "var(--rosso-forte)", fontSize: 12 }}>Inserisci due valori positivi, con il minimo inferiore al massimo, oppure lascia entrambi vuoti.</p>}</div>;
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
            {...dis(!!paceError || invalidRanges.length > 0, "target_non_valido")}
            className="tap-target"
            style={{ flex: 1, background: "var(--inchiostro)", color: "var(--crema)", border: "none", borderRadius: "var(--radius-pill)", padding: "12px 0", fontSize: 14, fontWeight: 600, cursor: paceError || invalidRanges.length ? "not-allowed" : "pointer", opacity: paceError || invalidRanges.length ? 0.45 : 1 }}
          >
            Fatto
          </button>
          <button data-track="workout-editor.oncancel" type="button" onClick={onCancel} className="tap-target" style={{ flex: 1, background: "var(--sabbia-chip)", border: "none", borderRadius: "var(--radius-pill)", padding: "12px 0", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
            Annulla
          </button>
        </div>
      </div>
    </div>
  );
}

const selectStyle: React.CSSProperties = {
  width: "100%",
  border: "1.5px solid var(--sabbia-bordo)",
  borderRadius: 10,
  background: "var(--crema-card)",
  fontSize: 14,
  padding: "8px 10px",
  boxSizing: "border-box",
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "block" }}>
      <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--inchiostro-70)", marginBottom: 6 }}>{label}</span>
      {children}
    </label>
  );
}
