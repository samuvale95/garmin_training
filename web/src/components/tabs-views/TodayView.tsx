"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ManualActivityModal } from "@/components/ManualActivityModal";
import { useToast } from "@/components/v2";
import { TodayScreen } from "@/components/v2/oggi/TodayScreen";
import { TodaySheets } from "@/components/v2/oggi/TodaySheets";
import { ArrivalStage, Pull } from "@/components/v2/oggi/Pull";
import {
  easySession,
  firstName,
  longDate,
  mainBand,
  primeMinutes,
  readinessCopy,
  resetLabel,
  sessionFigures,
  sessionPhases,
  softenSession,
  weekdayName,
} from "@/components/v2/oggi/model";
import type { FoodRowVM, PostVM, RowVM, SessionVM, SheetId, TodayVM, WatchState } from "@/components/v2/oggi/viewModel";
import { apiGet, apiPost } from "@/lib/apiClient";
import { portionsInline } from "@/lib/fuelMoment";
import { useCalendarAccess } from "@/lib/guards";
import { useAthleteIdentity } from "@/lib/identity";
import { recordMoveDecision } from "@/lib/moveWarnings";
import { usePrefersReducedMotion } from "@/lib/motion";
import {
  useActivities,
  useAdaptation,
  useAddSession,
  useAnswerAdaptation,
  useBodyToday,
  useCheckAdaptation,
  useCheckIns,
  useCredits,
  useDayVerdict,
  useFuelTargets,
  useGarminDevice,
  useGarminPushStatus,
  useGenerateSessionVariant,
  useRaceGoal,
  useRefreshServerData,
  useRemoveSession,
  useRescheduleWorkout,
  useRetryGarminPush,
  useSaveCheckIn,
  useStoredActivities,
  useStravaActivityMatches,
  useStravaStatus,
  useUpdateSession,
  useWeekSummary,
  useWeekWorkouts,
  useWorkoutAnalysis,
} from "@/lib/queries";
import { classifySession, effectiveDescription, effectiveTitle, shiftDateKey, toDateKey, weekBounds, workoutsToSessions, type DisplaySession } from "@/lib/sessionVisuals";
import { usePassoStore } from "@/lib/store";
import { useTrainingSlot } from "@/lib/trainingHabits";
import { useScreenReady } from "@/lib/useScreenReady";
import { useWatchSyncStatus } from "@/lib/watchSync";
import type { CheckIn, CompletedActivity, FuelTargets, MoveCheck, ScheduledWorkout, SessionLoad, TrainingSession, VariantPresetId, WorkoutAnalysis } from "@/lib/types";

const VERDICT_WORD: Record<WorkoutAnalysis["verdict_status"], string> = {
  ottimo: "Centrata",
  da_rivedere: "Da rivedere",
  anomalia_rilevata: "Da controllare",
};

const LOAD_WORD: Record<SessionLoad, string> = {
  riposo: "Giorno leggero",
  facile: "Giorno leggero",
  moderato: "Giorno medio",
  duro: "Giorno di qualità",
  molto_lungo: "Giorno di carico",
};

const SPORT_WORD: Record<string, string> = {
  running: "corsa",
  cycling: "bici",
  swimming: "nuoto",
  strength_training: "forza",
  calisthenics: "calisthenics",
};

function minutesAgoLabel(ts: number): string | null {
  if (!ts) return null;
  const m = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (m < 1) return "adesso";
  if (m === 1) return "1 minuto fa";
  if (m < 60) return `${m} minuti fa`;
  const h = Math.round(m / 60);
  return h === 1 ? "1 ora fa" : `${h} ore fa`;
}

function clock(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

/** The day's meals as rows of the Cibo sheet: time and meal, the food, the number that
 * matters for it (carbohydrate before, protein after). */
export function foodRows(fuel: FuelTargets | undefined): FoodRowVM[] {
  if (!fuel) return [];
  const rows: FoodRowVM[] = [];
  fuel.meals.forEach((meal) => {
    rows.push({
      key: meal.key,
      label: meal.clock ? `${meal.clock}, ${meal.name.toLowerCase()}` : meal.name,
      sub: portionsInline(meal.portions) || meal.timing,
      value: meal.role === "post" ? `${Math.round(meal.protein_g)} g di proteine` : `${Math.round(meal.carb_g)} g di carboidrati`,
    });
    if (meal.role === "pre" && fuel.during) {
      const [a, b] = fuel.during.total_carb_g;
      rows.push({ key: "during", label: "Durante", sub: fuel.during.note, value: b > 0 ? `${a}–${b} g di carboidrati` : "Acqua" });
    }
  });
  return rows;
}

/** Oggi (W1-O). Collects the real data, builds the view model, and wires the actions;
 * the layout lives in components/v2/oggi. */
export function TodayView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const reduced = usePrefersReducedMotion();
  const access = useCalendarAccess({ redirectWhenEmpty: false });
  const identity = useAthleteIdentity();

  const today = new Date();
  const todayKey = toDateKey(today);
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const { start, end } = weekBounds(today);
  const mondayKey = toDateKey(start);
  const sundayKey = toDateKey(end);

  const plan = access.plan;
  const garmin = access.garminConnected;
  const liveMode = !plan && garmin;
  const workoutsQuery = useWeekWorkouts(today, liveMode);
  const sessions: DisplaySession[] = useMemo(() => (plan ? plan.sessions : workoutsQuery.data?.workouts ?? []), [plan, workoutsQuery.data]);
  const planSessionsWeek = useMemo(() => (plan ? plan.sessions.filter((s) => s.date >= mondayKey && s.date <= sundayKey) : []), [plan, mondayKey, sundayKey]);

  const stravaStatus = useStravaStatus();
  const stravaMatches = useStravaActivityMatches(planSessionsWeek, !!plan && !!stravaStatus.data?.connected && planSessionsWeek.length > 0);
  const recentActivities = useActivities(yesterdayKey, todayKey, access.ready && garmin);
  const storedToday = useStoredActivities(todayKey, todayKey, access.ready);
  const recentCheckIns = useCheckIns(yesterdayKey, todayKey, access.ready);
  const bodyQuery = useBodyToday();
  const { goal } = useRaceGoal(plan, access.ready);
  const watchSync = useWatchSyncStatus();
  const avvisami = usePassoStore((s) => s.prefs.avvisamiSeIlCorpoNonRegge);
  const manualWeight = usePassoStore((s) => s.manualWeight);

  const todaySessions = sessions.filter((s) => s.date === todayKey);
  const primary = todaySessions[0] ?? null;
  const primaryPlan = plan ? (primary as TrainingSession | null) : null;
  const verdictQuery = useDayVerdict(primaryPlan, goal, avvisami && !watchSync.blocking && access.ready);

  const activitiesOn = (day: string) => (recentActivities.data?.activities ?? []).filter((a) => a.date === day);
  const trainedOn = (day: string) => (garmin ? activitiesOn(day).length > 0 : !!plan?.sessions.some((s) => s.date === day));
  const checkInOn = (day: string) => recentCheckIns.data?.checkins.find((c) => c.date === day) ?? null;
  const checkInReady = recentCheckIns.isSuccess && (!garmin || recentActivities.isSuccess);
  const checkInDay: "oggi" | "ieri" | null = !checkInReady
    ? null
    : trainedOn(todayKey) || checkInOn(todayKey)
      ? "oggi"
      : trainedOn(yesterdayKey) && !checkInOn(yesterdayKey)
        ? "ieri"
        : null;

  // Adaptation: once a day from here (and after every check-in). Only with a plan.
  const checkAdaptation = useCheckAdaptation();
  const hasPlan = !!plan;
  useEffect(() => {
    if (access.ready && hasPlan) checkAdaptation();
  }, [access.ready, hasPlan, checkAdaptation]);
  const adaptationQuery = useAdaptation(hasPlan);
  const answerAdaptation = useAnswerAdaptation();

  // Food.
  const training = useTrainingSlot(todayKey, access.ready);
  const planOrLive = plan ? plan.sessions : workoutsToSessions(workoutsQuery.data?.workouts ?? []);
  const fuelTargets = useFuelTargets(todayKey, planOrLive, manualWeight?.weightKg, access.ready && training.ready, training.slot);

  // Post-run.
  const doneToday = !!stravaMatches.data?.matches[todayKey]?.matched || (!!primary && trainedOn(todayKey));
  const runToday: CompletedActivity | null = activitiesOn(todayKey).find((a) => a.sport === "running") ?? activitiesOn(todayKey)[0] ?? null;
  const postMode = !!primary && doneToday && !!runToday;
  const analysisQuery = useWorkoutAnalysis(runToday?.activity_id ?? null, postMode);
  const weekSummary = useWeekSummary(mondayKey, access.ready && hasPlan);

  // Watch.
  const pushStatus = useGarminPushStatus(access.ready && garmin && hasPlan);
  const device = useGarminDevice(access.ready && garmin);
  const retryPush = useRetryGarminPush();

  // Actions.
  const refresh = useRefreshServerData();
  const updateSession = useUpdateSession();
  const removeSession = useRemoveSession();
  const addSession = useAddSession();
  const reschedule = useRescheduleWorkout();
  const generateVariant = useGenerateSessionVariant();
  const credits = useCredits();
  const saveCheckIn = useSaveCheckIn();

  const [sheet, setSheetState] = useState<SheetId | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const keepKey = `passo-keep-session-${todayKey}`;
  // "Tengo la seduta" holds for the rest of the visit (sessionStorage), never longer.
  const [kept, setKept] = useState(() => {
    try {
      return typeof window !== "undefined" && window.sessionStorage.getItem(keepKey) === "1";
    } catch {
      return false;
    }
  });
  const [proposalBusy, setProposalBusy] = useState(false);
  const [arrival, setArrival] = useState<{ step: number; done: boolean } | null>(null);

  useScreenReady(access.ready && !(liveMode && workoutsQuery.isPending), "/today");


  const hrefFor = useCallback(
    (session: DisplaySession) => {
      const planned = session as TrainingSession;
      if (plan && planned.id) return `/session/${encodeURIComponent(planned.id)}`;
      const w = session as unknown as ScheduledWorkout;
      return w.scheduled_workout_id ? `/workout/${w.scheduled_workout_id}?date=${w.date}` : "/week";
    },
    [plan],
  );

  const creditsLeft = credits.data ? Math.max(0, credits.data.edits.limit - credits.data.edits.used) : null;
  const exhausted = !!credits.data && !credits.data.unlimited && creditsLeft === 0;
  const setSheet = (id: SheetId | null) => {
    // The first time Adatta is opened with the week's AI edits spent, say so first.
    if (id === "adatta" && exhausted && sheet !== "quota_finita") {
      setSheetState("quota_finita");
      return;
    }
    setSheetState(id);
  };

  /* ---------------------------------------------------------------- arrival loader */

  const canArrive = garmin && !!primary && !doneToday && primary.sport === "running";
  const startArrival = async () => {
    setArrival({ step: 0, done: false });
    try {
      await refresh.mutateAsync();
    } catch {
      /* the cached copy stays: carry on reading */
    }
    setArrival({ step: 1, done: false });
    let found: CompletedActivity | null = null;
    try {
      const res = await queryClient.fetchQuery({
        queryKey: ["garmin", "activities", yesterdayKey, todayKey],
        queryFn: ({ signal }) => apiGet<{ activities: CompletedActivity[] }>("/garmin/activities", { start: yesterdayKey, end: todayKey }, signal),
        staleTime: 0,
      });
      found = res.activities.find((a) => a.date === todayKey) ?? null;
    } catch {
      found = null;
    }
    if (!found) {
      setArrival(null);
      toast.show("Nessuna corsa nuova dall’orologio.");
      return;
    }
    setArrival({ step: 2, done: false });
    try {
      await queryClient.fetchQuery({
        queryKey: ["coach", "workout-analysis", found.activity_id],
        queryFn: ({ signal }) => apiGet<WorkoutAnalysis | null>(`/coach/workout-analysis/${found!.activity_id}`, undefined, signal),
        staleTime: Infinity,
      });
    } catch {
      /* the analysis is read again on the screen */
    }
    setArrival({ step: 2, done: true });
    window.setTimeout(() => setArrival(null), reduced ? 1200 : 1800);
  };
  const onPull = () => (canArrive ? startArrival() : refresh.mutateAsync().catch(() => undefined));

  /* ---------------------------------------------------------------- view model */

  const verdict = verdictQuery.data ?? null;
  const readiness = access.ready ? readinessCopy(bodyQuery.data, verdict) : null;

  const pushFor = primaryPlan?.id ? pushStatus.data?.sessions.find((p) => p.session_id === primaryPlan.id) : undefined;
  const watch: WatchState | null = !garmin
    ? null
    : liveMode
      ? { state: "ok", line: "Già sul tuo orologio, dal calendario Garmin", device: device.data?.device_name ?? null, lastCheck: minutesAgoLabel(workoutsQuery.dataUpdatedAt) }
      : pushFor
        ? {
            state: pushFor.status,
            line: pushFor.status === "ok" ? "Già sul tuo orologio" : pushFor.status === "pending" ? "In invio all’orologio" : "Non è arrivata all’orologio",
            device: device.data?.device_name ?? null,
            lastCheck: minutesAgoLabel(pushStatus.dataUpdatedAt),
          }
        : pushStatus.data
          ? { state: "unknown", line: "Non ancora inviata all’orologio", device: device.data?.device_name ?? null, lastCheck: minutesAgoLabel(pushStatus.dataUpdatedAt) }
          : null;

  const sessionVM: SessionVM | null = primary
    ? (() => {
        const f = sessionFigures(primary);
        return {
          title: f.title,
          kicker: `Oggi, ${SPORT_WORD[primary.sport] ?? classifySession(primary).label.toLowerCase()}`,
          minutes: f.minutes,
          km: f.km,
          pace: f.pace,
          repeats: f.repeats,
          phases: sessionPhases(primary),
          description: effectiveDescription(primary),
          running: primary.sport === "running",
          href: hrefFor(primary),
          watch,
          editable: !!primaryPlan?.id,
          done: doneToday,
        };
      })()
    : null;

  const alternative = verdict?.alternative ?? null;
  const proposal =
    !doneToday && !kept && primaryPlan?.id && alternative && verdict && (verdict.state === "cauto" || verdict.state === "scarico") ? { detail: alternative.detail, label: alternative.label } : null;

  const analysis = analysisQuery.data ?? null;
  const plannedMinutes = sessionVM?.minutes ?? 0;
  const post: PostVM | null =
    postMode && primary && runToday
      ? (() => {
          const stored = storedToday.data?.activities.find((a) => a.activity_id === runToday.activity_id);
          const at = clock(stored?.start_time);
          const duration = analysis?.duration_min ?? runToday.duration_min ?? null;
          const segs = analysis?.segments ?? [];
          const values = segs.flatMap((g) => Array.from({ length: Math.max(1, Math.round(g.duration_min)) }, () => g.avg_pace_sec)).filter((v) => v > 0);
          const band = mainBand(primary);
          return {
            context: `${effectiveTitle(primary)}${at ? `, alle ${at}` : ""}`,
            verdict: analysis ? VERDICT_WORD[analysis.verdict_status] : "Fatta",
            verdictText: analysis?.headline ?? (runToday.distance_km ? `${runToday.distance_km.toLocaleString("it-IT", { maximumFractionDigits: 1 })} km${duration ? `, ${primeMinutes(duration)}` : ""}.` : null),
            ring: plannedMinutes > 0 && duration ? Math.min(100, Math.round((duration / plannedMinutes) * 100)) : null,
            ringSub: "del piano",
            pace: segs.length >= 2 && values.length >= 2 ? { values, avg: analysis?.avg_pace_formatted ?? null, band: band ? [band.slow, band.fast] : null, minutes: duration ?? values.length } : null,
            checkin: checkInOn(todayKey),
            href: hrefFor(primary),
            loading: analysisQuery.isPending,
          };
        })()
      : null;

  const ws = weekSummary.data;
  const weekDone = ws && ws.planned_sessions > 0 && ws.done_sessions >= ws.planned_sessions ? { done: ws.done_sessions, planned: ws.planned_sessions, minutes: ws.done_minutes } : null;

  // Rows.
  const fuel = fuelTargets.data;
  const preMeal = fuel?.meals.find((m) => m.role === "pre");
  const postMeal = fuel?.meals.find((m) => m.role === "post");
  const rows: RowVM[] = [];
  const mode: TodayVM["mode"] = !access.ready ? "loading" : !plan && !garmin ? "empty" : postMode ? "post" : primary ? "pre" : "rest";

  if (mode === "pre" && canArrive) {
    rows.push({ key: "arrive", icon: "sync", label: "Hai già corso?", value: "Scarica la corsa", onClick: () => void startArrival(), track: "today.arrival" });
  }
  const yesterdayPlan = plan?.sessions.find((s) => s.date === yesterdayKey);
  if (yesterdayPlan && garmin && recentActivities.isSuccess && !trainedOn(yesterdayKey) && !stravaMatches.data?.matches[yesterdayKey]?.matched) {
    rows.push({ key: "missed", icon: "sync", label: "Ieri", value: `${effectiveTitle(yesterdayPlan)} saltata`, sub: "Puoi spostarla in un altro giorno", href: `/week?date=${yesterdayKey}`, track: "today.missed" });
  }
  if (mode === "pre") {
    rows.push(
      preMeal
        ? { key: "food", icon: "food", label: "Prima di correre", value: `${Math.round(preMeal.carb_g)} g di carbo`, sheet: "cibo", track: "today.food" }
        : { key: "food", icon: "food", label: "Cibo di oggi", value: fuel ? LOAD_WORD[fuel.today.load] : "Indicazioni", sheet: "cibo", track: "today.food" },
    );
  } else if (mode === "post") {
    rows.push(
      postMeal
        ? { key: "food", icon: "food", label: "Entro un’ora", value: `${Math.round(postMeal.protein_g)} g di proteine`, sheet: "cibo", track: "today.food" }
        : { key: "food", icon: "food", label: "Cibo di oggi", value: fuel ? LOAD_WORD[fuel.today.load] : "Indicazioni", sheet: "cibo", track: "today.food" },
    );
  }
  const tomorrow = sessions.find((s) => s.date === tomorrowKey);
  const tomorrowValue = tomorrow ? `${effectiveTitle(tomorrow)}` : "Riposo";
  rows.push({ key: "tomorrow", icon: tomorrow ? "bolt" : "moon", label: "Domani", value: tomorrowValue, href: `/week?date=${tomorrowKey}`, track: "today.tomorrow" });
  if (mode === "rest") {
    rows.push({ key: "food", icon: "food", label: "Cibo", value: fuel ? LOAD_WORD[fuel.today.load] : "Indicazioni", sheet: "cibo", track: "today.food" });
    if (!tomorrow) {
      const next = sessions.filter((s) => s.date > tomorrowKey).sort((a, b) => a.date.localeCompare(b.date))[0];
      if (next) rows.push({ key: "next", icon: "piano", label: "Prossimo", sub: longDate(next.date), value: effectiveTitle(next), href: hrefFor(next), track: "today.next" });
    }
  }

  const others: RowVM[] = todaySessions.slice(1).map((s, i) => ({
    key: `other-${i}`,
    glyph: classifySession(s).kind,
    label: effectiveTitle(s),
    sub: [classifySession(s).label, sessionFigures(s).minutes > 0 ? primeMinutes(sessionFigures(s).minutes) : null].filter(Boolean).join(" · "),
    value: stravaMatches.data?.matches[s.date]?.matched ? "Fatta" : undefined,
    href: hrefFor(s),
    track: "today.day-session",
  }));
  // Workouts outside the plan (calcetto, a ride): listed, never judged.
  (storedToday.data?.activities ?? [])
    .filter((a) => !(postMode && a.activity_id === runToday?.activity_id))
    .forEach((a) => {
      others.push({ key: `act-${a.activity_id}`, icon: "check", label: a.title, sub: [a.label, a.minutes ? primeMinutes(a.minutes) : null].filter(Boolean).join(" · "), value: "Fatta", track: "today.offplan" });
    });

  const adaptation = adaptationQuery.data?.adaptation;
  const adaptationVM =
    adaptation && adaptation.status === "pending" && adaptation.changes.length > 0
      ? {
          id: adaptation.id,
          busy: answerAdaptation.isPending,
          lines: adaptation.changes.map((c) => {
            const day = weekdayName(c.date);
            return `${day[0].toUpperCase()}${day.slice(1)}: ${c.after.join(", ") || "riposo"} invece di ${c.before.join(", ") || "riposo"}. ${c.reason}`;
          }),
        }
      : null;

  const vm: TodayVM = {
    mode,
    dateKey: access.ready ? todayKey : null,
    firstName: firstName(identity.name),
    readiness,
    proposal,
    session: sessionVM,
    next: null,
    others,
    post,
    weekDone,
    rows,
    restText: trainedOn(yesterdayKey) ? "Ieri hai spinto: oggi le gambe si ricostruiscono." : "Oggi niente corsa: il riposo è parte del piano.",
    stale: watchSync.blocking,
    live: liveMode,
    adaptation: adaptationVM,
    checkinYesterday: checkInDay === "ieri",
  };

  /* ---------------------------------------------------------------- actions */

  const applyProposal = () => {
    if (!alternative || !primaryPlan?.id || proposalBusy) return;
    const id = primaryPlan.id;
    setProposalBusy(true);
    const done = (ok: boolean) => {
      setProposalBusy(false);
      if (ok) toast.show(garmin ? "Adattata. Aggiorno l’orologio." : "Adattata.");
    };
    if (alternative.kind === "soften") void updateSession(id, softenSession).then(done);
    else if (alternative.kind === "easy") void updateSession(id, easySession).then(done);
    else void updateSession(id, (s) => ({ ...s, date: shiftDateKey(s.date, 1) })).then(done);
  };
  const keepSession = () => {
    setKept(true);
    try {
      window.sessionStorage.setItem(keepKey, "1");
    } catch {
      /* storage unavailable: kept for this visit */
    }
  };

  const days = Array.from({ length: 7 }, (_, i) => {
    const key = shiftDateKey(todayKey, i);
    const [y, m, d] = key.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return {
      key,
      letter: date.toLocaleDateString("it-IT", { weekday: "narrow" }).toUpperCase(),
      day: d,
      busy: sessions.some((s) => s.date === key && s !== primary),
      current: key === primary?.date,
    };
  });

  const liveWorkout = liveMode ? (primary as unknown as ScheduledWorkout | null) : null;
  const move = primary
    ? {
        data: {
          title: effectiveTitle(primary),
          phases: sessionVM?.phases ?? [],
          days,
          editable: !!primaryPlan?.id,
          credits: credits.data
            ? { left: creditsLeft ?? 0, limit: credits.data.edits.limit, reset: resetLabel(credits.data.edits.resets_at), unlimited: credits.data.unlimited }
            : null,
        },
        actions: {
          checkMove: async (date: string): Promise<MoveCheck | null> => {
            if (!primaryPlan?.id) return null;
            return apiPost<MoveCheck>("/plan/move-check", { session_id: primaryPlan.id, date, from_date: primaryPlan.date });
          },
          move: async (date: string, check: MoveCheck | null, adapted: boolean): Promise<boolean> => {
            const day = weekdayName(date);
            if (primaryPlan?.id) {
              const id = primaryPlan.id;
              const from = primaryPlan.date;
              const easier = adapted ? check?.adapted : null;
              const ok = await updateSession(id, (s) => (easier ? { ...s, title: easier.title, description: easier.description, steps: easier.steps, date } : { ...s, date }));
              if (ok && check && check.warnings.length > 0) recordMoveDecision({ sessionId: id, from, to: date, check }, adapted ? "adatta" : "confermo");
              if (ok) toast.show(`Spostata a ${day}.${garmin ? " Aggiorno l’orologio." : ""}`);
              return ok;
            }
            if (liveWorkout) {
              try {
                await reschedule.mutateAsync({ workout: liveWorkout, newDate: date });
                toast.show(`Spostata a ${day} sul calendario Garmin.`);
                return true;
              } catch {
                return false;
              }
            }
            return false;
          },
          skip: () => {
            if (!primaryPlan?.id) return;
            const before = primaryPlan;
            removeSession(primaryPlan.id);
            setSheetState(null);
            checkAdaptation(true);
            toast.show("Seduta saltata. Il piano si sistema.", {
              action: { label: "Annulla", onClick: () => void addSession({ ...before, id: undefined }) },
            });
          },
          generate: (preset: VariantPresetId) =>
            generateVariant.mutateAsync({ session_id: primaryPlan?.id ?? null, session: primaryPlan?.id ? null : (primary as TrainingSession), instruction: "", preset }),
          applyVariant: async (variant: TrainingSession): Promise<boolean> => {
            if (!primaryPlan?.id) return false;
            const ok = await updateSession(primaryPlan.id, (s) => ({ ...s, title: variant.title, description: variant.description, steps: variant.steps }));
            if (ok) toast.show(garmin ? "Adattata. Aggiorno l’orologio." : "Adattata.");
            return ok;
          },
        },
      }
    : null;

  const checkinDate = checkInDay === "ieri" ? yesterdayKey : todayKey;
  const onSaveCheckin = async (c: CheckIn) => {
    await saveCheckIn.mutateAsync(c);
    checkAdaptation(true);
    toast.show("Check-in salvato.");
    if (c.date === todayKey && weekDone) {
      const key = `passo-festa-${mondayKey}`;
      let seen = false;
      try {
        seen = window.localStorage.getItem(key) === "1";
        window.localStorage.setItem(key, "1");
      } catch {
        seen = true;
      }
      if (!seen) router.push("/today/festa");
    }
  };

  return (
    <Pull onRefresh={onPull}>
      <TodayScreen
        vm={vm}
        actions={{
          openSheet: setSheet,
          applyProposal,
          keepSession,
          proposalBusy,
          answerAdaptation: (action) => adaptation && answerAdaptation.mutate({ id: adaptation.id, action }),
          addManual: () => setManualOpen(true),
        }}
      />
      <TodaySheets
        sheet={sheet}
        setSheet={setSheet}
        session={sessionVM}
        move={move}
        checkin={{ date: checkinDate, dayLabel: checkInDay === "ieri" ? "ieri" : "oggi", trained: trainedOn(checkinDate), existing: checkInOn(checkinDate), onSave: onSaveCheckin }}
        food={{ advice: fuel?.advice ?? null, rows: foodRows(fuel), loading: fuelTargets.isPending && access.ready, error: fuelTargets.isError }}
        watchRetry={{ run: () => retryPush.mutate(), busy: retryPush.isPending }}
      />
      <ManualActivityModal isOpen={manualOpen} onClose={() => setManualOpen(false)} />
      {arrival && <ArrivalStage step={arrival.step} done={arrival.done} kicker={today.getHours() < 12 ? "Corsa di stamattina" : "Corsa di oggi"} onClose={() => setArrival(null)} />}
    </Pull>
  );
}
