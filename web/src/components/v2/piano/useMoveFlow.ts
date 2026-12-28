"use client";

import { describeError } from "@/lib/errorText";
import { useRef, useState } from "react";
import { evaluateSessionSchedule, useMoveSession } from "@/lib/moveWarnings";
import { useCredits, useIsRewritten, useRescheduleWorkout } from "@/lib/queries";
import { shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import type { ScheduledWorkout, TrainingSession } from "@/lib/types";
import type { MoveSheetProps, StripDay } from "./DayScreens";
import { dateOf, dayMonth } from "./sessionInfo";
import { useTodayKey } from "@/lib/today";

const INITIALS = ["D", "L", "M", "M", "G", "V", "S"];

export interface MoveTarget {
  date: string;
  planSession?: TrainingSession;
  workout?: ScheduledWorkout;
}

/** Days a session can move to: the seven from `from` (or today, for a missed one). */
export function stripFrom(firstKey: string, fromKey: string, busyDays: Set<string>, todayKey: string, isRewritten: (k: string) => boolean): StripDay[] {
  return Array.from({ length: 7 }, (_, i) => {
    const key = shiftDateKey(firstKey, i);
    const d = dateOf(key);
    return { key, initial: INITIALS[d.getDay()], day: d.getDate(), busy: busyDays.has(key), disabled: key === fromKey || key < todayKey || isRewritten(key) };
  });
}

/** State and actions of the "Sposta o adatta" sheet for one session: conflict check before
 * the move (`/plan/check-session`), then the same move as the week's drag (plan session:
 * `useMoveSession`, which re-checks afterwards and raises the warning sheet; watch calendar
 * entry: `useRescheduleWorkout`). */
export function useMoveFlow(target: MoveTarget | null, busyDays: Set<string>, onMoved?: (to: string) => void) {
  const todayKey = useTodayKey();
  const { move, busy } = useMoveSession();
  const reschedule = useRescheduleWorkout();
  const { isRewritten } = useIsRewritten();
  const credits = useCredits();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"sposta" | "adatta">("sposta");
  const [picked, setPicked] = useState<string | null>(null);
  const [check, setCheck] = useState<MoveSheetProps["check"]>({ state: "idle" });
  const seq = useRef(0);

  const runCheck = async (to: string) => {
      if (!target) return null;
      const id = ++seq.current;
      if (!target.planSession) {
        setCheck({ state: "idle" });
        return null;
      }
      setCheck({ state: "checking" });
      try {
        const s = target.planSession;
        const result = await evaluateSessionSchedule({ session_id: s.id ?? null, date: to, sport: s.sport, title: s.title, steps: s.steps, priority: s.priority ?? null });
        if (id !== seq.current) return null;
        setCheck(result.warnings.length ? { state: "warn", message: result.warnings[0].message } : { state: "ok" });
        return result;
      } catch {
        if (id === seq.current) setCheck({ state: "error" });
        return null;
      }
  };

  const pick = (key: string) => {
    setPicked(key);
    void runCheck(key);
  };

  const doMove = (to: string) => {
    if (!target || reschedule.isPending) return;
    if (target.planSession?.id) {
      move(target.planSession.id, target.date, to);
      setOpen(false);
      onMoved?.(to);
    } else if (target.workout) {
      setOpen(false);
      reschedule.mutate({ workout: target.workout, newDate: to }, {
        onSuccess: (result) => { if (result) onMoved?.(to); },
      });
    }
  };

  const first = target ? (target.date < todayKey ? todayKey : target.date) : todayKey;
  const strip = target ? stripFrom(target.date < todayKey ? todayKey : shiftDateKey(first, -((dateOf(first).getDay() + 6) % 7)), target.date, busyDays, todayKey, isRewritten) : [];
  const plan = credits.data;
  const edits = plan
    ? { left: plan.unlimited ? plan.edits.limit : Math.max(0, plan.edits.limit - plan.edits.used), limit: plan.edits.limit, when: `fino al ${dayMonth(toDateKey(new Date(plan.edits.resets_at)))}` }
    : null;

  const sheet: MoveSheetProps = {
    open,
    onClose: () => setOpen(false),
    mode,
    onMode: setMode,
    strip,
    fromKey: target?.date ?? "",
    picked,
    onPick: pick,
    check,
    moving: busy || reschedule.isPending,
    onConfirm: () => picked && doMove(picked),
    edits,
    adaptHref: target?.planSession?.id ? `/session/${target.planSession.id}` : target?.workout ? `/workout/${target.workout.scheduled_workout_id}?date=${target.date}` : null,
  };

  return {
    sheet,
    openSheet: (m: "sposta" | "adatta" = "sposta") => {
      setMode(m);
      setPicked(null);
      setCheck({ state: "idle" });
      setOpen(true);
    },
    moveTo: doMove,
    runCheck,
    moving: busy || reschedule.isPending,
    error: reschedule.isError ? describeError(reschedule.error, "Non sono riuscito a spostare l’allenamento su Garmin.").message : null,
  };
}
