"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { keepPreviousData, useMutation, useMutationState, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPatch, apiPost, apiPostForm, apiPut } from "./apiClient";
import { usePassoStore } from "./store";
import { clearTrackingQueue } from "./tracker";
import { shiftDateKey, toDateKey, weekBounds } from "./sessionVisuals";
import type {
  AthleteDataInput,
  AthleteDataResponse,
  Credits,
  DeleteAccountResult,
  PersonalRecords,
  ProfileStats,
  UserSettings,
  UserSettingsPatch,
  SessionVariantRequest,
  SessionVariantResponse,
  ActivityForm,
  Adaptation,
  AerobicEfficiencyData,
  CoachTrend,
  AthleteLevel,
  AthleteProfile,
  CheckIn,
  BodyMetrics,
  BodySnapshot,
  CoachPlan,
  CompletedActivity,
  ExecutionBlock,
  ConflictAssessment,
  DayEnergy,
  DayVerdict,
  DeleteResult,
  DeviceInfo,
  FitnessFatigueData,
  FoodDay,
  FoodEntries,
  FoodEntry,
  FoodHistory,
  FuelStatus,
  FuelTargets,
  GarminStatus,
  GeneratePlanResult,
  GoalFit,
  LoadSnapshot,
  ManualActivityIn,
  Narrative,
  PersonalCorrelationsData,
  PlanDiff,
  PlanListResponse,
  Progress,
  RaceGoal,
  SessionSlot,
  RacePredictionData,
  RescheduleResult,
  ScheduledWorkout,
  Shoe,
  StravaActivityMatch,
  StoredActivity,
  StravaStatus,
  SyncJobStatus,
  TrainingSession,
  WeekSummary,
  WorkoutAnalysis,
  ZoneRecalibrationData,
} from "./types";

// ---- how long an answer stays good --------------------------------------------------------

/** The default for anything that tracks "now": five minutes, matching the QueryClient's
 * own default (providers.tsx). */
const LIVE_STALE_TIME = 5 * 60_000;

/** ...and the rule for everything that doesn't.
 *
 * A date range that has already ended cannot change on its own: a completed activity is
 * a fact, and Garmin's calendar for a past week only ever changes because *this app*
 * wrote to it -- which invalidates the `garmin` keys outright (see `useRescheduleWorkout`,
 * `useApplyDeletion`, the sync job) and so overrides any staleTime set here. Paging back
 * to a week already looked at therefore costs nothing, however long ago it was looked
 * at, instead of re-paying a Garmin round-trip every five minutes. `useRefreshServerData`
 * remains the "ask again anyway" escape hatch, and invalidation ignores staleness too.
 *
 * The day of margin is for timezones: this device may be a day ahead of the server that
 * answers, and a range that is still "today" for anyone involved must not be frozen. */
const PAST_RANGE_MARGIN_DAYS = 1;

function isPastDate(dateKey: string): boolean {
  return dateKey < shiftDateKey(toDateKey(new Date()), -PAST_RANGE_MARGIN_DAYS);
}

/** `Infinity` for a range that has ended, the live default otherwise. */
function rangeStaleTime(end: string): number {
  return isPastDate(end) ? Infinity : LIVE_STALE_TIME;
}

// ---- plan / sessions (server-backed, mirrored to localStorage -- see usePlanQuery below) ---

/** The plan's own cache key. Deliberately *not* `["plan", ...]`-prefixed: the diff and
 * the sync job used to share that prefix, so any `invalidateQueries({queryKey:["plan"]})`
 * would have blown away the localStorage-backed plan alongside them. */
const PLAN_KEY = ["plan-state"] as const;

const PLAN_STORAGE_KEY = "passo-plan";
/** Zustand's old `persist` key (store.ts) that used to hold `plan` alongside prefs/
 * profile/etc, wrapped as `{state: {...}, version}`. Read as a one-time migration
 * fallback so a plan imported before this move to TanStack Query isn't orphaned. */
const LEGACY_STORAGE_KEY = "passo-device-state";

export interface PlanState {
  yamlText: string;
  sessions: TrainingSession[];
  filename: string | null;
  importedAt: string | null;
  /** The race this plan is written for, when it states one (see `RaceGoal`). */
  goal?: RaceGoal | null;
  planId?: string;
  planName?: string;
  sports?: string[];
  mode?: "replace" | "merge" | "new_plan";
}

function readLegacyPlan(): PlanState | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) ?? "null");
    return raw?.state?.plan ?? null;
  } catch {
    return null;
  }
}

export function readPersistedPlan(): PlanState | null {
  if (typeof window === "undefined") return null;
  try {
    const current = JSON.parse(localStorage.getItem(PLAN_STORAGE_KEY) ?? "null");
    if (current) return current;
  } catch {
    // fall through to the legacy read below
  }
  return readLegacyPlan();
}

function persistPlan(plan: PlanState | null): void {
  if (typeof window === "undefined") return;
  if (plan) localStorage.setItem(PLAN_STORAGE_KEY, JSON.stringify(plan));
  else localStorage.removeItem(PLAN_STORAGE_KEY);
}

/** Whether the plan has been restored yet (from the server, falling back to
 * localStorage), as a tiny external store. It is a property of the browser tab, not of
 * any one component -- the first `usePlanQuery` to mount restores the plan for
 * everybody -- and keeping it outside React is also what lets `isHydrated` flip only
 * once the restore has actually landed, so nobody can ever observe `isHydrated ===
 * true` next to a plan that hasn't been restored yet. */
let planHydrated = false;
/** Set synchronously, before the `GET /plan` round-trip even starts -- unlike
 * `planHydrated`, which only flips once that call resolves. Without a separate,
 * synchronous guard, two `usePlanQuery` mounts in the same tick (Settimana's guard and
 * Oggi's, say) would each see `planHydrated === false` and both fire the request. */
let planHydrationStarted = false;
const planHydrationListeners = new Set<() => void>();

function subscribePlanHydration(onChange: () => void): () => void {
  planHydrationListeners.add(onChange);
  return () => planHydrationListeners.delete(onChange);
}

export function resetPlanHydration(): void {
  planHydrated = false;
  planHydrationStarted = false;
  for (const listener of planHydrationListeners) listener();
}

function restorePersistedPlanOnce(queryClient: ReturnType<typeof useQueryClient>): void {
  if (planHydrationStarted) return;
  planHydrationStarted = true;
  const local = readPersistedPlan();

  apiGet<{ plan: PlanState | null }>("/plan")
    .then(({ plan: remote }) => {
      if (remote) {
        // The server has a copy -- it wins over whatever this device had cached,
        // exactly the same way a second device or a cleared browser should see it.
        applyPlanLocally(queryClient, remote);
      } else if (local) {
        // Nothing server-side yet, but this device already has a plan from before the
        // move to server-backed storage (or a stretch spent offline): push it up once,
        // rather than let the switch silently orphan it.
        writePlan(queryClient, local);
      }
    })
    .catch(() => {
      // Offline, or the request failed (e.g. transient auth/network error) -- allow the
      // next mount to retry `/plan` instead of staying stuck empty for the whole session.
      planHydrationStarted = false;
      if (local) applyPlanLocally(queryClient, local);
    })
    .finally(() => {
      planHydrated = true;
      for (const listener of planHydrationListeners) listener();
    });
}

/** The active plan: server-backed (Postgres, one row per user -- see `training_plan/
 * db.py`'s `user_plan` table), with a localStorage mirror for an instant same-tab
 * paint and offline resilience. It lives in the TanStack Query cache like every other
 * piece of app data, but with no real `queryFn` (there is nothing to fetch through
 * `useQuery` itself -- the restore below drives the cache directly) -- `staleTime:
 * Infinity` keeps it from ever being silently refetched into nothing. All writes go
 * through `writePlan`, which updates the cache, mirrors to localStorage, and pushes to
 * the server in the same call.
 *
 * The restore itself happens in an effect, not in `initialData`: Next.js server-renders
 * this ("use client") page too, where neither `localStorage` nor a real session exist,
 * so seeding synchronously would make the client's first render disagree with the
 * server-rendered HTML and trigger a React hydration-mismatch (a full, jank-y
 * client-side re-render of the tree). Deferring it to `useEffect` keeps the first
 * client render identical to the server's (both start from `null`), then hydrates once
 * the restore lands -- `isHydrated` lets callers that redirect on a missing plan (see
 * guards.ts) hold off until then, so an existing plan doesn't cause a spurious bounce
 * to /import.
 */
export function usePlanQuery(enabled = true) {
  const queryClient = useQueryClient();
  const isHydrated = useSyncExternalStore(
    subscribePlanHydration,
    () => {
      if (planHydrated) return true;
      // If localStorage already holds a plan on this client, treat as hydrated immediately
      if (typeof window !== "undefined" && readPersistedPlan() != null) return true;
      return false;
    },
    () => false
  );

  useEffect(() => {
    if (!enabled) return;
    // Seed local plan immediately into query cache so first render has real data synchronously
    const local = readPersistedPlan();
    if (local && !queryClient.getQueryData(PLAN_KEY)) {
      queryClient.setQueryData<PlanState | null>(PLAN_KEY, local);
    }
    restorePersistedPlanOnce(queryClient);
  }, [queryClient, enabled]);

  const query = useQuery({
    enabled,
    queryKey: PLAN_KEY,
    queryFn: (): PlanState | null => null,
    initialData: () => (typeof window !== "undefined" ? readPersistedPlan() : null),
    staleTime: Infinity,
    gcTime: Infinity,
  });

  return { ...query, isHydrated };
}

function applyPlanLocally(queryClient: ReturnType<typeof useQueryClient>, next: PlanState | null): void {
  queryClient.setQueryData<PlanState | null>(PLAN_KEY, next);
  persistPlan(next);
}

/** Best-effort: the query cache + localStorage mirror (updated synchronously, just
 * before this call) stay this tab's source of truth regardless of whether the request
 * succeeds -- a save made offline reaches the server on the next `writePlan` call, or
 * gets pushed by `restorePersistedPlanOnce`'s own migration path on the next load. */
function persistPlanToServer(queryClient: ReturnType<typeof useQueryClient>, plan: PlanState | null): void {
  const request = plan
    ? apiPut<{ goal: RaceGoal | null; sessions?: TrainingSession[] }>("/plan", {
        goal: plan.goal
          ? {
              // Only the stated facts travel: `phase` and `days_to_race` are derived
              // from the date, and the server recomputes them on every read.
              race_date: plan.goal.race_date,
              distance_km: plan.goal.distance_km,
              name: plan.goal.name,
              target_time_seconds: plan.goal.target_time_seconds,
            }
          : null,
        yaml_text: plan.yamlText,
        sessions: plan.sessions,
        filename: plan.filename,
        imported_at: plan.importedAt ?? new Date().toISOString(),
        // The whole-plan write is an import now (see `schemas.PlanIn`): without this
        // marker the server ignores the sessions.
        import: true,
        mode: plan.mode ?? "replace",
        plan_id: plan.planId ?? undefined,
        plan_name: plan.planName ?? plan.filename ?? undefined,
        sports: plan.sports ?? undefined,
      })
    : apiDelete<{ ok: boolean }>("/plan");

  request
    .then((saved) => {
      queryClient.invalidateQueries({ queryKey: PLANS_LIST_KEY });
      nudgeGarminPush(queryClient);
      // The imported sessions come back with the ids the server gave them; without
      // adopting those, the next edit would have nothing to address.
      if (plan && "sessions" in saved && saved.sessions) {
        const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
        if (current && current.sessions.length === saved.sessions.length) {
          applyPlanLocally(queryClient, { ...current, sessions: saved.sessions });
        }
      }
      // The goal comes back carrying its derived `phase` and `days_to_race`, computed
      // in the one place that owns that rule (`models.race_phase`) -- worth adopting
      // whenever it's an answer to what's still on screen. Two shapes of that: the goal
      // we sent came back with its derived fields (guard on the race date, so a reply
      // that arrives after the user has already changed the goal again isn't applied to
      // a stale race), or we sent no goal at all and this is this plan's first save --
      // `save_plan` then adopts whatever race was set before any plan existed (see
      // `training_plan/db.py`), which this client never stated and so must still pick up.
      if (!plan || !("goal" in saved) || !saved.goal) return;
      const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
      if (!current) return;
      if (plan.goal && current.goal?.race_date !== saved.goal.race_date) return;
      if (!plan.goal && current.goal) return; // a goal was set locally since this request went out
      applyPlanLocally(queryClient, { ...current, goal: saved.goal });
    })
    // Said out loud rather than swallowed: a refused write looked saved until the next
    // load quietly brought the old plan back.
    .catch(() => reportSaveFailed());
}

function writePlan(queryClient: ReturnType<typeof useQueryClient>, next: PlanState | null): void {
  applyPlanLocally(queryClient, next);
  persistPlanToServer(queryClient, next);
}

export function useSetPlan() {
  const queryClient = useQueryClient();
  return (plan: PlanState) => writePlan(queryClient, plan);
}

export function useClearPlan() {
  const queryClient = useQueryClient();
  return () => writePlan(queryClient, null);
}

/** Clear account data held by this browser. Server data and connections remain available
 * to the signed-in account and will be fetched again after a reload. Keep the auth
 * session and the user's device-level tracking choice intact. */
export function clearLocalAccountData(queryClient: ReturnType<typeof useQueryClient>): void {
  queryClient.clear();
  usePassoStore.setState(usePassoStore.getInitialState());
  usePassoStore.persist.clearStorage();
  clearTrackingQueue();
  if (typeof window === "undefined") return;
  for (const key of [PLAN_STORAGE_KEY, LEGACY_STORAGE_KEY, "passo-query-cache", ADAPTATION_CHECKED_KEY]) {
    localStorage.removeItem(key);
  }
  for (const key of Object.keys(sessionStorage)) {
    if (key === "passo.return-history" || key.startsWith("passo-program-wizard:") || key.startsWith("passo-editor:")) {
      sessionStorage.removeItem(key);
    }
  }
}

export function useResetAllLocalData() {
  const queryClient = useQueryClient();
  return () => clearLocalAccountData(queryClient);
}

/** "Ask again, now": the user-facing refresh.
 *
 * Reads are cached on both sides -- in this client for minutes, and in the backend's own
 * TTL cache -- which is what makes moving between screens instant. Refreshing therefore
 * has to clear the server's copy first, otherwise refetching would just re-read the same
 * cached answer. Data stays on screen throughout; it's replaced when the new one lands.
 */
export function useRefreshServerData() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ cleared: boolean }>("/cache/clear"),
    onSettled: () => {
      // Everything except the local plan, which has no server side to refresh.
      queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== PLAN_KEY[0],
      });
    },
  });
}

// ---- the race goal, before any plan exists to hold it -------------------------------------

/** How far ahead a live Garmin calendar is read when there is no race yet to bound the
 * window by -- long enough to say "you have sessions ahead" honestly, short enough that
 * a mostly-empty calendar doesn't cost a wide, mostly-empty request. Once a goal is set
 * the real bound is the race date, not this. */
export const GOAL_LOOKAHEAD_DAYS = 56;

const STANDALONE_GOAL_KEY = ["standalone-goal"] as const;

/** The race set without an imported plan (`training_plan/db.py`'s `user_goal` table) --
 * live Garmin-calendar-only mode's only place to keep one, since the plan's own `goal`
 * column needs a plan row to hang off of. Disabled once a plan exists: `save_plan`
 * adopts whatever was stored here into a user's first plan, so nothing here can still
 * be the answer for someone who has one. */
function useStandaloneGoalQuery(enabled: boolean) {
  return useQuery({
    queryKey: STANDALONE_GOAL_KEY,
    queryFn: ({ signal }) => apiGet<{ goal: RaceGoal | null }>("/goal", undefined, signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** The race this account is training for, wherever it actually lives: inside the plan
 * once one is imported, standalone before that. Every screen that shows or edits a goal
 * reads it from here rather than `plan?.goal` directly, so a live-mode race doesn't
 * silently disappear for want of a plan to hold it. `enabled` should track the caller's
 * own "do we know yet whether there's a plan" flag (`useCalendarAccess`'s `ready`, say)
 * -- fetching standalone before that would show "no goal" and then a goal blinking in. */
export function useRaceGoal(plan: PlanState | null, enabled = true): { goal: RaceGoal | null; isLoading: boolean } {
  const standalone = useStandaloneGoalQuery(enabled && !plan);
  if (plan) return { goal: plan.goal ?? null, isLoading: false };
  return { goal: standalone.data?.goal ?? null, isLoading: enabled && standalone.isLoading };
}

/** Set or clear the race this account is training for.
 *
 * With a plan this is an edit like any other: it goes through `writePlan`, so it lands
 * in the cache, the localStorage mirror and the server in one call, and a plan
 * downloaded afterwards carries the goal (see `serializePlanToYaml`). Without one --
 * live Garmin-calendar mode -- there is no plan to edit, so it goes to the standalone
 * table instead; the moment a plan does get imported, `save_plan` folds it in there and
 * this table stops being read.
 */
export function useSetRaceGoal() {
  const queryClient = useQueryClient();
  return (goal: RaceGoal | null) => {
    const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
    if (current) {
      writePlan(queryClient, { ...current, goal });
      return;
    }
    queryClient.setQueryData<{ goal: RaceGoal | null }>(STANDALONE_GOAL_KEY, { goal });
    const goalPayload = goal
      ? { race_date: goal.race_date, distance_km: goal.distance_km, name: goal.name, target_time_seconds: goal.target_time_seconds }
      : null;
    apiPut<{ goal: RaceGoal | null }>("/goal", { goal: goalPayload })
      .then((saved) => queryClient.setQueryData(STANDALONE_GOAL_KEY, saved))
      .catch(() => reportSaveFailed());
  };
}

// ---- one session at a time (see training_plan/plan_store.py) ------------------------------
//
// The server owns the plan: each session has an id and its own endpoint, so an edit here
// never rewrites sessions this tab did not touch -- the AI writing next week while this
// tab edits today can no longer undo each other. Every write is optimistic: the cache and
// the localStorage mirror change at once, the request follows, and a failed request puts
// back exactly the session it was about.

type SessionPatchBody = Pick<TrainingSession, "date" | "sport" | "title" | "description" | "steps">;

function contentOf(session: TrainingSession): SessionPatchBody {
  return {
    date: session.date,
    sport: session.sport,
    title: session.title,
    description: session.description ?? null,
    steps: session.steps,
  };
}

function replaceSessionLocally(
  queryClient: ReturnType<typeof useQueryClient>,
  id: string,
  replace: (session: TrainingSession | undefined) => TrainingSession | null
): void {
  const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
  if (!current) return;
  const exists = current.sessions.some((s) => s.id === id);
  const sessions = exists
    ? current.sessions.flatMap((s) => {
        if (s.id !== id) return [s];
        const next = replace(s);
        return next ? [next] : [];
      })
    : (() => {
        const next = replace(undefined);
        return next ? [...current.sessions, next] : current.sessions;
      })();
  applyPlanLocally(queryClient, { ...current, sessions });
}

/** Edit or move one session by id. The server locks it: a session the user touched is
 * one the AI will leave alone. */
export function useUpdateSession() {
  const queryClient = useQueryClient();
  return (id: string, updater: (session: TrainingSession) => TrainingSession) => {
    const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
    const before = current?.sessions.find((s) => s.id === id);
    if (!before) return Promise.resolve(false);
    const after: TrainingSession = { ...updater(before), id, origin: before.origin, locked: true };
    replaceSessionLocally(queryClient, id, () => after);

    return apiPatch<TrainingSession>(`/plan/sessions/${id}`, contentOf(after))
      .then((saved) => {
        replaceSessionLocally(queryClient, id, () => saved);
        nudgeGarminPush(queryClient);
        return true;
      })
      .catch(() => {
        replaceSessionLocally(queryClient, id, () => before);
        reportSaveFailed();
        return false;
      });
  };
}

/** Adds a session (screen 10b create mode, `/coach/plan` prescriptions) and returns its
 * id at once -- chosen here, so the caller can navigate before the request returns. */
export function useAddSession() {
  const queryClient = useQueryClient();
  return (session: TrainingSession): string => {
    const id = crypto.randomUUID();
    const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
    if (!current) {
      applyPlanLocally(queryClient, { yamlText: "", sessions: [], filename: null, importedAt: new Date().toISOString() });
    }
    const created: TrainingSession = { ...session, id, origin: "manual", locked: true };
    replaceSessionLocally(queryClient, id, () => created);

    apiPost<TrainingSession>("/plan/sessions", { ...contentOf(created), id })
      .then((saved) => {
        replaceSessionLocally(queryClient, id, () => saved);
        nudgeGarminPush(queryClient);
      })
      .catch(() => {
        replaceSessionLocally(queryClient, id, () => null);
        reportSaveFailed();
      });
    return id;
  };
}

/** Awaited save for editors: navigation follows server acknowledgement. Publication is separate. */
export function useSavePlanSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, session }: { id?: string; session: TrainingSession }) => id
      ? apiPatch<TrainingSession>(`/plan/sessions/${id}`, contentOf(session))
      : apiPost<TrainingSession>("/plan/sessions", { ...contentOf(session), id: crypto.randomUUID() }),
    onSuccess: (saved) => {
      if (!queryClient.getQueryData(PLAN_KEY)) applyPlanLocally(queryClient, { yamlText: "", sessions: [], filename: null, importedAt: new Date().toISOString() });
      replaceSessionLocally(queryClient, saved.id!, () => saved);
      queryClient.invalidateQueries({ queryKey: ["plan-list"] });
      queryClient.invalidateQueries({ queryKey: ["plan-diff"] });
      nudgeGarminPush(queryClient);
    },
  });
}

export function useRemoveSession() {
  const queryClient = useQueryClient();
  return (id: string) => {
    const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
    const before = current?.sessions.find((s) => s.id === id);
    if (!before) return;
    replaceSessionLocally(queryClient, id, () => null);

    apiDelete<{ ok: boolean }>(`/plan/sessions/${id}`)
      .then(() => nudgeGarminPush(queryClient))
      .catch(() => {
        replaceSessionLocally(queryClient, id, () => before);
        reportSaveFailed();
      });
  };
}

export function useToggleSessionShort() {
  const queryClient = useQueryClient();
  return (id: string) => {
    const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
    const before = current?.sessions.find((s) => s.id === id);
    if (!before) return;
    const optimistic: TrainingSession = {
      ...before,
      is_short_active: !before.is_short_active,
    };
    replaceSessionLocally(queryClient, id, () => optimistic);

    apiPost<TrainingSession>(`/plan/sessions/${id}/toggle-short`, {})
      .then((saved) => {
        replaceSessionLocally(queryClient, id, () => saved);
        nudgeGarminPush(queryClient);
      })
      .catch(() => {
        replaceSessionLocally(queryClient, id, () => before);
        reportSaveFailed();
      });
  };
}

const SESSION_VARIANT_TIMEOUT_MS = 120_000;

/** Rejects with `QuotaError` (`isQuotaError`, apiClient) when the week's AI edits are spent
 * and the request has no preset to fall back on. Credits are refreshed either way. */
export function useGenerateSessionVariant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: SessionVariantRequest) =>
      apiPost<SessionVariantResponse>(
        "/plan/session-variant",
        payload,
        undefined,
        SESSION_VARIANT_TIMEOUT_MS,
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: CREDITS_KEY }),
  });
}

/** A session by id, with a fallback for the numeric URLs of before sessions had ids:
 * `/session/3` still finds the fourth session, and the caller redirects to its id. */
export function findPlanSession(plan: PlanState | null | undefined, param: string): TrainingSession | null {
  if (!plan) return null;
  const byId = plan.sessions.find((s) => s.id === param);
  if (byId) return byId;
  return /^\d+$/.test(param) ? plan.sessions[Number(param)] ?? null : null;
}

// ---- garmin connection -----------------------------------------------------------------

export function useGarminStatus() {
  return useQuery({
    queryKey: ["garmin", "status"],
    queryFn: ({ signal }) => apiGet<GarminStatus>("/garmin/status", undefined, signal),
    refetchInterval: (query) => (query.state.data?.cooldown_active ? 10_000 : 30_000),
  });
}

export function useConnectGarmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { email: string; password: string; mfa_code?: string }) =>
      apiPost<{ connected: boolean; mfa_required?: boolean }>("/garmin/connect", payload),
    onSuccess: (data) => {
      if (data.connected) {
        queryClient.invalidateQueries({ queryKey: ["garmin", "status"] });
        // A different account may be behind this login -- the old one's name and photo
        // must not survive it.
        queryClient.invalidateQueries({ queryKey: ["garmin", "profile"] });
      }
    },
  });
}

export function useCompleteGarminMfa() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { mfa_code: string }) =>
      apiPost<{ connected: boolean; mfa_required?: boolean }>("/garmin/connect/mfa", payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["garmin", "status"] });
      queryClient.invalidateQueries({ queryKey: ["garmin", "profile"] });
    },
  });
}

export function useDisconnectGarmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ connected: boolean }>("/garmin/disconnect"),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["garmin", "status"] });
      const previous = queryClient.getQueryData<GarminStatus>(["garmin", "status"]);
      queryClient.setQueryData<GarminStatus | undefined>(["garmin", "status"], (old) =>
        old ? { ...old, connected: false } : old
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context) queryClient.setQueryData(["garmin", "status"], context.previous);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["garmin", "status"] });
      queryClient.invalidateQueries({ queryKey: ["garmin", "device"] });
      queryClient.invalidateQueries({ queryKey: ["garmin", "profile"] });
    },
  });
}

export function useGarminDevice(enabled = true) {
  return useQuery({
    queryKey: ["garmin", "device"],
    queryFn: ({ signal }) => apiGet<DeviceInfo>("/garmin/device", undefined, signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** The Garmin account's own name/photo -- the avatar's fallback when Strava has none
 * (see `useAthleteIdentity`). Long `staleTime`: who the user is does not change while
 * they use the app, and this is read on every screen with an avatar in the corner. */
export function useGarminProfile(enabled = true) {
  return useQuery({
    queryKey: ["garmin", "profile"],
    queryFn: ({ signal }) => apiGet<AthleteProfile>("/garmin/profile", undefined, signal),
    enabled,
    staleTime: 60 * 60_000,
  });
}

// ---- plan: parse / diff -----------------------------------------------------------------

/** What `/plan/parse` answers: the sessions, and the race the file states (or null).
 * Both travel together because both come out of the same validation pass -- a file with
 * a broken `goal:` block is a rejected file, not a plan with no goal. */
export interface ParsedPlanResponse {
  sessions: TrainingSession[];
  goal: RaceGoal | null;
}

export function useParsePlanText() {
  return useMutation({
    mutationFn: (yamlText: string) => {
      const form = new FormData();
      form.set("yaml_text", yamlText);
      return apiPostForm<ParsedPlanResponse>("/plan/parse", form);
    },
  });
}

export function useParsePlanFile() {
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.set("file", file);
      return apiPostForm<ParsedPlanResponse>("/plan/parse", form);
    },
  });
}

/** Stable, short cache key for a plan's contents.
 *
 * The plan itself used to be embedded in the query key. That works (keys are hashed
 * deterministically) but re-hashes the entire session list on every render, and any
 * edit mints a brand-new entry -- so a cheap content hash is used instead. */
function planFingerprint(sessions: TrainingSession[]): string {
  const source = JSON.stringify(sessions);
  let hash = 5381;
  for (let i = 0; i < source.length; i += 1) hash = ((hash << 5) + hash + source.charCodeAt(i)) | 0;
  return `${sessions.length}:${(hash >>> 0).toString(36)}`;
}

/** The plan-vs-calendar diff, content comparison included.
 *
 * `check_content` makes the backend read every matched workout back from Garmin to
 * compare step contents -- that's what detects a session edited in place, which both Oggi
 * ("N differenze") and /diff need. It used to run with `staleTime: 0, gcTime: 0` and no
 * server-side cache, so *every* visit to Oggi re-paid a calendar read plus one Garmin
 * call per session, and bouncing Oggi -> Settimana -> Oggi paid it twice.
 *
 * Now: one shared cache entry (Oggi and /diff use the same key), those per-session calls
 * go out concurrently, and the backend caches the answer too. It can only become wrong if
 * the plan changes -- a new fingerprint, hence a new key -- or if the calendar changes,
 * which invalidates it server-side (`invalidate_calendar`). */
export function usePlanDiff(sessions: TrainingSession[] | null) {
  return useQuery({
    queryKey: ["plan-diff", sessions ? planFingerprint(sessions) : null],
    queryFn: ({ signal }) => apiPost<PlanDiff>("/plan/diff", { sessions, check_content: true }, signal),
    enabled: !!sessions && sessions.length > 0,
    // Keep showing the previous answer while a plan edit recomputes the new one,
    // instead of dropping back to "no data" (and an empty screen) in between.
    placeholderData: keepPreviousData,
  });
}

/** How the sessions already in the plan line up with the race.
 *
 * The point of this endpoint is that nothing needs re-importing: a goal named today is
 * read against the sessions written last month. Keyed on both, so editing either
 * recomputes. */
export function useGoalFit(sessions: TrainingSession[], goal: RaceGoal | null | undefined, enabled = true) {
  const goalPayload = goal
    ? { race_date: goal.race_date, distance_km: goal.distance_km, name: goal.name, target_time_seconds: goal.target_time_seconds }
    : null;
  return useQuery({
    queryKey: ["plan-goal-fit", goal?.race_date ?? null, goal?.distance_km ?? null, sessions.length ? planFingerprint(sessions) : null],
    queryFn: ({ signal }) => apiPost<GoalFit>("/plan/goal-fit", { sessions, goal: goalPayload }, signal),
    enabled: enabled && !!goal,
    staleTime: 30 * 60_000,
  });
}

/** The same reading, phrased. Separate request, same reason as everywhere else: the
 * screen paints from the deterministic headline and swaps this in when it lands. */
export function useGoalFitNarrative(sessions: TrainingSession[], goal: RaceGoal | null | undefined, enabled = true) {
  const goalPayload = goal
    ? { race_date: goal.race_date, distance_km: goal.distance_km, name: goal.name, target_time_seconds: goal.target_time_seconds }
    : null;
  return useQuery({
    queryKey: ["plan-goal-fit-narrative", goal?.race_date ?? null, goal?.distance_km ?? null, sessions.length ? planFingerprint(sessions) : null],
    queryFn: ({ signal }) => apiPost<Narrative>("/plan/goal-fit/narrative", { sessions, goal: goalPayload }, signal),
    enabled: enabled && !!goal,
    staleTime: 30 * 60_000,
  });
}

function goalPayloadOf(goal: RaceGoal | null | undefined) {
  return goal
    ? { race_date: goal.race_date, distance_km: goal.distance_km, name: goal.name, target_time_seconds: goal.target_time_seconds }
    : null;
}

function goalPredictionKey(name: string, sessions: TrainingSession[], goal: RaceGoal | null | undefined) {
  return [
    name,
    goal?.race_date ?? null,
    goal?.distance_km ?? null,
    goal?.target_time_seconds ?? null,
    sessions.length ? planFingerprint(sessions) : null,
  ];
}

/** Goal confidence: the band and its three inputs (prediction, adherence, risk). */
export function useGoalPrediction(sessions: TrainingSession[], goal: RaceGoal | null | undefined, enabled = true) {
  return useQuery({
    queryKey: goalPredictionKey("plan-goal-prediction", sessions, goal),
    queryFn: ({ signal }) => apiPost<RacePredictionData>("/plan/goal-prediction", { sessions, goal: goalPayloadOf(goal) }, signal),
    enabled: enabled && !!goal,
    staleTime: 10 * 60_000,
  });
}

/** The same assessment in one or two sentences -- the model's, or the templated
 * `summary` when the model is not there (`source` says which). */
export function useGoalPredictionNarrative(sessions: TrainingSession[], goal: RaceGoal | null | undefined, enabled = true) {
  return useQuery({
    queryKey: goalPredictionKey("plan-goal-prediction-narrative", sessions, goal),
    queryFn: ({ signal }) => apiPost<Narrative>("/plan/goal-prediction/narrative", { sessions, goal: goalPayloadOf(goal) }, signal),
    enabled: enabled && !!goal,
    staleTime: 30 * 60_000,
  });
}

// ---- plan: sync job ----------------------------------------------------------------------

/** Drop every cached view of the Garmin calendar -- call it after a write lands.
 *
 * A sync job writes to the calendar from a *background thread*, long after the request
 * that started it returned, so no mutation's `onSettled` can stand in for this. Without
 * it the week, the workout's own step structure, and the plan diff all keep serving
 * their pre-write answers for the rest of their stale time, and the screen you land on
 * after saving shows the workout exactly as it was. */
export function useInvalidateCalendarData() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["garmin", "workouts"] });
    queryClient.invalidateQueries({ queryKey: ["garmin", "workout-session"] });
    queryClient.invalidateQueries({ queryKey: ["plan-diff"] });
  }, [queryClient]);
}

export function useStartSync() {
  return useMutation({
    mutationFn: (payload: {
      to_create: TrainingSession[];
      changed: Array<{
        session: TrainingSession;
        scheduled_workout_id: number;
        workout_id: number;
        workout_date: string;
        workout_sport: string;
        workout_title: string;
      }>;
    }) => apiPost<{ job_id: string }>("/plan/sync", payload),
  });
}

export function useSyncJobStatus(jobId: string | null) {
  return useQuery({
    queryKey: ["sync-job", jobId],
    queryFn: ({ signal }) => apiGet<SyncJobStatus>(`/plan/sync/${jobId}`, undefined, signal),
    enabled: !!jobId,
    // Poll only while the job is actually running -- once done/cancelled/failed the
    // final snapshot is written into writeJobHistory and polling stops.
    refetchInterval: (query) => (query.state.data?.status === "running" ? 500 : false),
  });
}

export function useCancelSync() {
  return useMutation({
    mutationFn: (jobId: string) => apiPost<{ ok: boolean }>(`/plan/sync/${jobId}/cancel`),
  });
}

// ---- garmin calendar / deletions ----------------------------------------------------------

/** Scheduled Garmin workouts for a date range.
 *
 * Prefer `useWeekWorkouts`/`useWorkoutsForDate` over calling this with an arbitrary
 * range: the cache is keyed by (start, end), so a single-day request is a guaranteed
 * miss against the week Oggi/Settimana already loaded -- which is exactly why opening a
 * day's detail used to trigger a fresh Garmin round-trip for data already on screen. */
/** One definition of "this range's scheduled workouts", shared by the hook and the
 * prefetch below so a warmed slot is always the one the screen goes on to read. */
function workoutsQueryOptions(start: string, end: string) {
  return {
    queryKey: ["garmin", "workouts", start, end] as const,
    queryFn: ({ signal }: { signal?: AbortSignal }) =>
      apiGet<{ workouts: ScheduledWorkout[] }>("/garmin/workouts", { start, end }, signal),
    staleTime: rangeStaleTime(end),
  };
}

export function useWorkouts(start: string, end: string, enabled = true) {
  return useQuery({
    ...workoutsQueryOptions(start, end),
    enabled,
    // Paging through weeks keeps the previous week visible until the next one lands.
    placeholderData: keepPreviousData,
  });
}

/** The calendar week containing `date` (any day in it) -- the one shape every screen
 * shares, so all of them hit the same cache entry. */
export function useWeekWorkouts(date: string | Date, enabled = true) {
  const reference = typeof date === "string" ? new Date(`${date}T00:00:00`) : date;
  const valid = !Number.isNaN(reference.getTime());
  const { start, end } = weekBounds(valid ? reference : new Date());
  return useWorkouts(toDateKey(start), toDateKey(end), enabled && valid);
}

/** Just the workouts scheduled on `date`, served from that date's cached *week*.
 *
 * Detail screens and the editor need one day, but asking for one day would cost its own
 * request; deriving it from the week they were opened from is free. */
export function useWorkoutsForDate(date: string, enabled = true) {
  const query = useWeekWorkouts(date, enabled && !!date);
  const workouts = query.data?.workouts.filter((w) => w.date === date);
  return { ...query, workouts: workouts ?? [] };
}

/** The full step structure behind a live Garmin-calendar workout (no local plan) --
 * lets `/workout/[id]` render the exact same session-detail view as an imported
 * plan's session, instead of only ever knowing date/sport/title (see
 * `ScheduledWorkout`). `workout` is the calendar entry from `useWorkouts`, whose
 * date/sport/title travel along as query params since Garmin's workout definition
 * itself carries no calendar date. */
/** One definition of "this workout's step structure", used by both the hook and the
 * prefetch below -- if the key and the fetch could drift apart, a prefetch would warm a
 * slot the screen never reads.
 *
 * The date is part of the key: the same workout definition scheduled on two days is two
 * different sessions, and keying on `workout_id` alone made the second one read the
 * first one's cached copy (wrong date, wrong "svolto" comparison). */
function workoutSessionKey(workout: ScheduledWorkout | null) {
  return ["garmin", "workout-session", workout?.workout_id ?? null, workout?.date ?? null] as const;
}

function fetchWorkoutSession(workout: ScheduledWorkout, signal?: AbortSignal) {
  return apiGet<TrainingSession>(
    `/garmin/workouts/${workout.workout_id}/session`,
    { date: workout.date, sport: workout.sport, title: workout.title },
    signal
  );
}

/** A workout's step structure only changes when it is edited here, which invalidates
 * this key -- so an hour for anything still ahead, and never for a day already run. */
function workoutSessionStaleTime(workout: ScheduledWorkout | null): number {
  if (workout && isPastDate(workout.date)) return Infinity;
  return 60 * 60_000;
}

export function useWorkoutSession(workout: ScheduledWorkout | null, enabled = true) {
  return useQuery({
    queryKey: workoutSessionKey(workout),
    queryFn: ({ signal }) => fetchWorkoutSession(workout!, signal),
    enabled: enabled && !!workout,
    staleTime: workoutSessionStaleTime(workout),
  });
}

/** Start a workout's step-structure fetch before its detail screen is even mounted.
 *
 * Used on touch-down from Settimana: the detail screen needs a Garmin read the week list
 * didn't, and starting it a few hundred milliseconds early is usually the difference
 * between arriving to content and arriving to a skeleton. */
export function usePrefetchWorkoutSession() {
  const queryClient = useQueryClient();
  return (workout: ScheduledWorkout | null) => {
    if (!workout) return;
    queryClient.prefetchQuery({
      queryKey: workoutSessionKey(workout),
      queryFn: ({ signal }) => fetchWorkoutSession(workout, signal),
      staleTime: workoutSessionStaleTime(workout),
    });
  };
}

function activitiesQueryOptions(start: string, end: string) {
  return {
    queryKey: ["garmin", "activities", start, end] as const,
    queryFn: ({ signal }: { signal?: AbortSignal }) =>
      apiGet<{ activities: CompletedActivity[] }>("/garmin/activities", { start, end }, signal),
    staleTime: rangeStaleTime(end),
  };
}

export function useActivities(start: string, end: string, enabled = true) {
  return useQuery({ ...activitiesQueryOptions(start, end), enabled });
}

/** Warms whole weeks that haven't been asked for yet -- Settimana calls it for the two
 * weeks either side of the one on screen, so paging is instant the *first* time too and
 * not only on the way back. Prefetching respects `staleTime`, so a week already in the
 * cache costs nothing here. */
export function usePrefetchWeeks(references: Date[], { workouts, activities }: { workouts: boolean; activities: boolean }) {
  const queryClient = useQueryClient();
  const ranges = references.map((reference) => {
    const { start, end } = weekBounds(reference);
    return [toDateKey(start), toDateKey(end)] as const;
  });
  // The effect must run when the *weeks* change, not on every render that rebuilt the
  // Date objects above.
  const fingerprint = ranges.map(([start, end]) => `${start}:${end}`).join("|");

  useEffect(() => {
    for (const range of fingerprint.split("|")) {
      const [start, end] = range.split(":");
      if (!start || !end) continue;
      if (workouts) queryClient.prefetchQuery(workoutsQueryOptions(start, end));
      if (activities) queryClient.prefetchQuery(activitiesQueryOptions(start, end));
    }
  }, [fingerprint, workouts, activities, queryClient]);
}

export function useDeletionPreview() {
  return useMutation({
    mutationFn: (payload: { start: string; end: string; sport?: string; title_match?: string }) =>
      apiPost<{ selected: ScheduledWorkout[] }>("/garmin/deletions/preview", payload),
  });
}

export function useApplyDeletion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (workouts: ScheduledWorkout[]) =>
      apiPost<{ results: DeleteResult[] }>("/garmin/deletions/apply", { workouts }),
    onMutate: async (workouts) => {
      const deletedIds = new Set(workouts.map((w) => w.scheduled_workout_id));
      await queryClient.cancelQueries({ queryKey: ["garmin", "workouts"] });
      const previous = queryClient.getQueriesData<{ workouts: ScheduledWorkout[] }>({ queryKey: ["garmin", "workouts"] });
      queryClient.setQueriesData<{ workouts: ScheduledWorkout[] } | undefined>({ queryKey: ["garmin", "workouts"] }, (old) =>
        old ? { workouts: old.workouts.filter((w) => !deletedIds.has(w.scheduled_workout_id)) } : old
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      context?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data));
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["garmin", "workouts"] });
    },
  });
}

/** Drags a live Garmin calendar entry onto a different day (Settimana). Optimistic,
 * same shape as `useApplyDeletion` above: the card has to jump to its new day
 * immediately, not wait a round-trip for Garmin to confirm the move. */
export function useRescheduleWorkout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ workout, newDate }: { workout: ScheduledWorkout; newDate: string }) =>
      apiPost<RescheduleResult>("/garmin/workouts/reschedule", { workout, new_date: newDate }),
    onMutate: async ({ workout, newDate }) => {
      await queryClient.cancelQueries({ queryKey: ["garmin", "workouts"] });
      const previous = queryClient.getQueriesData<{ workouts: ScheduledWorkout[] }>({ queryKey: ["garmin", "workouts"] });
      queryClient.setQueriesData<{ workouts: ScheduledWorkout[] } | undefined>({ queryKey: ["garmin", "workouts"] }, (old) =>
        old
          ? {
              workouts: old.workouts.map((w) =>
                w.scheduled_workout_id === workout.scheduled_workout_id ? { ...w, date: newDate } : w
              ),
            }
          : old
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      context?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data));
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["garmin", "workouts"] });
      queryClient.invalidateQueries({ queryKey: ["garmin", "workout-session"] });
    },
  });
}

// ---- body insights (read-only) -------------------------------------------------------------

export function useBodyToday() {
  return useQuery({
    queryKey: ["body", "today"],
    queryFn: ({ signal }) => apiGet<BodySnapshot>("/body/today", undefined, signal),
    staleTime: 5 * 60_000,
  });
}

export function useBodyLoad() {
  return useQuery({
    queryKey: ["body", "load"],
    queryFn: ({ signal }) => apiGet<LoadSnapshot>("/body/load", undefined, signal),
    staleTime: 5 * 60_000,
  });
}

export function useFitnessFatigue(lookbackDays = 60) {
  return useQuery({
    queryKey: ["body", "fitness-fatigue", lookbackDays],
    queryFn: ({ signal }) =>
      apiGet<FitnessFatigueData>(`/body/fitness-fatigue?lookback_days=${lookbackDays}`, undefined, signal),
    staleTime: 5 * 60_000,
  });
}

export function useAerobicEfficiency(lookbackDays = 90) {
  return useQuery({
    queryKey: ["body", "aerobic-efficiency", lookbackDays],
    queryFn: ({ signal }) =>
      apiGet<AerobicEfficiencyData>(`/body/aerobic-efficiency?lookback_days=${lookbackDays}`, undefined, signal),
    staleTime: 10 * 60_000,
  });
}

/** Personal correlations: sleep, overnight HRV, and resting HR vs running efficiency and pace. */
export function usePersonalCorrelations(lookbackDays = 90) {
  return useQuery({
    queryKey: ["body", "correlations", lookbackDays],
    queryFn: ({ signal }) =>
      apiGet<PersonalCorrelationsData>(`/body/correlations?lookback_days=${lookbackDays}`, undefined, signal),
    staleTime: 15 * 60_000,
  });
}

/** Today's state, and what it means for today's session.
 *
 * The session and the goal travel in the request because the plan lives on the device.
 * Keyed on both, so editing the plan (or the race) recomputes rather than serving a
 * verdict about a session that is no longer today's. */
export function useDayVerdict(session: TrainingSession | null, goal: RaceGoal | null | undefined, enabled = true) {
  const goalPayload = goal
    ? { race_date: goal.race_date, distance_km: goal.distance_km, name: goal.name, target_time_seconds: goal.target_time_seconds }
    : null;
  return useQuery({
    queryKey: ["body", "readiness", session?.date ?? null, session?.title ?? null, goal?.race_date ?? null],
    queryFn: ({ signal }) => apiPost<DayVerdict>("/body/readiness", { session, goal: goalPayload }, signal),
    enabled,
    // Overnight figures are computed once, by Garmin, while you sleep.
    staleTime: 30 * 60_000,
  });
}

/** The same verdict, phrased by the model. Fetched separately, exactly like the
 * fuelling narrative: the screen paints from the deterministic headline and swaps this
 * in when (and if) it lands. */
export function useDayVerdictNarrative(session: TrainingSession | null, goal: RaceGoal | null | undefined, enabled = true) {
  const goalPayload = goal
    ? { race_date: goal.race_date, distance_km: goal.distance_km, name: goal.name, target_time_seconds: goal.target_time_seconds }
    : null;
  return useQuery({
    queryKey: ["body", "readiness-narrative", session?.date ?? null, session?.title ?? null, goal?.race_date ?? null],
    queryFn: ({ signal }) => apiPost<Narrative>("/body/readiness/narrative", { session, goal: goalPayload }, signal),
    enabled,
    staleTime: 30 * 60_000,
  });
}

/** Does this morning's readiness clash with the next planned session?
 *
 * `enabled` matters here: with no session to assess there is nothing to ask, and this
 * hook used to fire `{next_session: null}` at the server anyway -- a full body snapshot
 * computed to answer "no conflict", on every single Oggi load with an empty tomorrow. */
export function useBodyConflict(nextSession: TrainingSession | null) {
  return useQuery({
    queryKey: ["body", "conflict", nextSession?.date ?? null],
    queryFn: ({ signal }) => apiPost<ConflictAssessment>("/body/conflict", { next_session: nextSession }, signal),
    enabled: !!nextSession,
  });
}

// ---- coach / technique ---------------------------------------------------------------------

/** How one finished activity was actually done: form metrics against their reference
 * bands, plus how the effort was distributed.
 *
 * A finished activity is a fact -- its numbers never change again -- so this is the one
 * query in the app with no reason ever to go stale. */
export function useActivityForm(activityId: number | null) {
  return useQuery({
    queryKey: ["coach", "technique", activityId],
    queryFn: ({ signal }) => apiGet<ActivityForm>(`/coach/technique/${activityId}`, undefined, signal),
    enabled: activityId != null,
    staleTime: Infinity,
  });
}

/** The same read, phrased by a coach. Fetched separately for the same reason as every
 * other narrative here: the screen paints from the deterministic headline and swaps
 * this in when (and if) it lands. */
export function useCoachNarrative(activityId: number | null, enabled = true) {
  return useQuery({
    queryKey: ["coach", "narrative", activityId],
    queryFn: ({ signal }) => apiGet<Narrative>(`/coach/technique/${activityId}/narrative`, undefined, signal),
    enabled: enabled && activityId != null,
    staleTime: Infinity,
  });
}

/** The same metrics, followed across recent sessions of one sport.
 *
 * The activity ids travel in the request because the screen already has the list on
 * screen -- having the server re-derive it would be two sources of truth for which
 * sessions the trend covers. Keyed on that list, so picking a different sport (or a
 * new session syncing) recomputes rather than serving a trend about other runs. */
export function useSportTrend(activityIds: number[], enabled = true) {
  return useQuery({
    queryKey: ["coach", "trend", activityIds.join(",")],
    queryFn: ({ signal }) => apiPost<CoachTrend>("/coach/trend", { activity_ids: activityIds }, signal),
    enabled: enabled && activityIds.length > 0,
    staleTime: Infinity,
  });
}

/** Multi-signal root-cause analysis for a completed workout. */
export function useWorkoutAnalysis(activityId: number | null, enabled = true) {
  return useQuery({
    queryKey: ["coach", "workout-analysis", activityId],
    queryFn: ({ signal }) => apiGet<WorkoutAnalysis | null>(`/coach/workout-analysis/${activityId}`, undefined, signal),
    enabled: enabled && activityId != null,
    staleTime: Infinity,
  });
}

/** The narrative for the workout root-cause analysis. */
export function useWorkoutAnalysisNarrative(activityId: number | null, enabled = true) {
  return useQuery({
    queryKey: ["coach", "workout-analysis-narrative", activityId],
    queryFn: ({ signal }) => apiGet<Narrative>(`/coach/workout-analysis/${activityId}/narrative`, undefined, signal),
    enabled: enabled && activityId != null,
    staleTime: Infinity,
  });
}

/** What the plan asked for, against what the streams say happened.
 *
 * The most expensive answer in the app -- a Strava match plus a stream fetch per session
 * -- so it is keyed on the block it describes and never refetched on its own. */
export function useExecutionBlock(sessions: TrainingSession[], enabled = true) {
  return useQuery({
    queryKey: ["coach", "execution", sessions.length ? planFingerprint(sessions) : null],
    queryFn: ({ signal }) => apiPost<ExecutionBlock>("/coach/execution", { sessions }, signal),
    enabled: enabled && sessions.length > 0,
    staleTime: Infinity,
  });
}

/** How this athlete actually trains, and the sessions that would change it.
 *
 * Reads the stored history and needs no imported plan -- which is the point: the
 * diagnosis is about what was done, and a plan file only says what was intended. */
export function useCoachPlan(days = 365) {
  return useQuery({
    queryKey: ["coach", "plan", days],
    queryFn: ({ signal }) => apiGet<CoachPlan>("/coach/plan", { days: String(days) }, signal),
    staleTime: 60 * 60_000,
  });
}

/** Automatic recalibration of LTHR and threshold pace, plus 5 training zones. */
export function useZoneRecalibration(lookbackDays = 70) {
  return useQuery({
    queryKey: ["coach", "zones", "recalibrate", lookbackDays],
    queryFn: ({ signal }) =>
      apiGet<ZoneRecalibrationData>(`/coach/zones/recalibrate?lookback_days=${lookbackDays}`, undefined, signal),
    staleTime: 30 * 60_000,
  });
}

/** Where the user is from a first run to athlete level, with what the next level asks
 * for. Computed server-side from the stored history; there is no way to set it. */
export function useAthleteLevel() {
  return useQuery({
    queryKey: ["profile", "level"],
    queryFn: ({ signal }) => apiGet<AthleteLevel>("/profile/level", undefined, signal),
    staleTime: 10 * 60_000,
  });
}

// ---- check-in -------------------------------------------------------------------------------

const checkInsKey = (start: string, end: string) => ["checkins", start, end] as const;

export function useCheckIns(start: string, end: string, enabled = true) {
  return useQuery({
    queryKey: checkInsKey(start, end),
    queryFn: ({ signal }) => apiGet<{ checkins: CheckIn[] }>("/checkins", { start, end }, signal),
    enabled,
    staleTime: LIVE_STALE_TIME,
  });
}

/** Save a day's answers. Every check-in range and the day's verdict (which reads them)
 * are refreshed: the verdict may change because of what was just said. */
export function useSaveCheckIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (checkin: CheckIn) =>
      apiPut<CheckIn>(`/checkins/${checkin.date}`, {
        effort: checkin.effort,
        body: checkin.body,
        pain_area: checkin.pain_area,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["checkins"] });
      queryClient.invalidateQueries({ queryKey: ["body", "readiness"] });
      queryClient.invalidateQueries({ queryKey: ["body", "readiness-narrative"] });
      queryClient.invalidateQueries({ queryKey: ["summary"] });
      queryClient.invalidateQueries({ queryKey: ["progress"] });
    },
  });
}

// ---- plan adaptation --------------------------------------------------------------------------

const ADAPTATION_KEY = ["plan", "adaptation"] as const;
const ADAPTATION_CHECK_KEY = ["plan-adaptation-check"] as const;
/** A replan waits on the model, like a generation. */
const ADAPTATION_TIMEOUT_MS = 4 * 60_000;
const ADAPTATION_CHECKED_KEY = "passo-adaptation-checked";

/** The server changed some sessions: adopt its plan. */
async function adoptServerPlan(queryClient: ReturnType<typeof useQueryClient>) {
  const { plan } = await apiGet<{ plan: PlanState | null }>("/plan");
  if (plan) applyPlanLocally(queryClient, plan);
  queryClient.invalidateQueries({ queryKey: ["plan-diff"] });
  queryClient.invalidateQueries({ queryKey: ["progress"] });
}

/** The pending proposal, or the adaptation applied today (see `plan_adaptation.py`). */
export function useAdaptation(enabled = true) {
  return useQuery({
    queryKey: ADAPTATION_KEY,
    queryFn: ({ signal }) => apiGet<{ adaptation: Adaptation | null }>("/plan/adaptation", undefined, signal),
    enabled,
    staleTime: LIVE_STALE_TIME,
  });
}

/** Look at what happened and adapt. `force` skips the once-a-day guard (after a check-in,
 * which is the most common reason to adapt). */
export function useCheckAdaptation() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationKey: ADAPTATION_CHECK_KEY,
    mutationFn: () =>
      apiPost<{ adaptation: Adaptation | null }>("/plan/adaptation/check", undefined, undefined, ADAPTATION_TIMEOUT_MS),
    onSuccess: async (result) => {
      if (result.adaptation) {
        queryClient.setQueryData(ADAPTATION_KEY, result);
        if (result.adaptation.status === "applied") await adoptServerPlan(queryClient);
      }
    },
  });
  return useCallback(
    (force = false) => {
      const today = toDateKey(new Date());
      try {
        if (!force && localStorage.getItem(ADAPTATION_CHECKED_KEY) === today) return;
        localStorage.setItem(ADAPTATION_CHECKED_KEY, today);
      } catch {
        // storage unavailable: check anyway, the server remembers what it handled
      }
      if (queryClient.isMutating({ mutationKey: ADAPTATION_CHECK_KEY }) > 0) return;
      mutation.mutate();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryClient]
  );
}

/** When the running check started, or null: the Oggi card shows the wait from it. */
export function useAdaptationCheckStartedAt(): number | null {
  const pending = useMutationState({
    filters: { mutationKey: ADAPTATION_CHECK_KEY, status: "pending" },
    select: (mutation) => mutation.state.submittedAt,
  });
  return pending.at(-1) ?? null;
}

export function useAnswerAdaptation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "accept" | "reject" | "undo" }) =>
      apiPost<{ adaptation: Adaptation | null }>(`/plan/adaptation/${id}/${action}`),
    onSuccess: async (result, { action }) => {
      queryClient.setQueryData(ADAPTATION_KEY, result);
      if (action !== "reject") await adoptServerPlan(queryClient);
    },
  });
}

export function useSetAdaptationMode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mode: "automatico" | "proposta" | null) => apiPut<AthleteLevel>("/profile/adaptation-mode", { mode }),
    onSuccess: (level) => queryClient.setQueryData(["profile", "level"], level),
  });
}

// ---- stored activities and the day's energy ------------------------------------------------

/** Every workout in the range from the stored history: all sports, Garmin and
 * Strava-only, copies counted once, with calories and their source. */
export function useStoredActivities(start: string, end: string, enabled = true) {
  return useQuery({
    queryKey: ["activities", start, end],
    queryFn: ({ signal }) => apiGet<{ activities: StoredActivity[] }>("/activities", { start, end }, signal),
    enabled,
    staleTime: rangeStaleTime(end),
  });
}

/** The day's energy at 360° (see `training_plan/energy.py`). */
export function useDayEnergy(date: string, enabled = true) {
  return useQuery({
    queryKey: ["energy", "day", date],
    queryFn: ({ signal }) => apiGet<DayEnergy>("/energy/day", { day: date }, signal),
    enabled,
    staleTime: LIVE_STALE_TIME,
  });
}

export function useCreateManualActivity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ManualActivityIn) =>
      apiPost<{ activity: StoredActivity }>("/activities/manual", payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activities"] });
      queryClient.invalidateQueries({ queryKey: ["energy"] });
      queryClient.invalidateQueries({ queryKey: ["coach"] });
      queryClient.invalidateQueries({ queryKey: ["plan"] });
    },
  });
}

export function useDeleteManualActivity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (activityId: number) =>
      apiDelete<{ deleted: boolean }>(`/activities/manual/${activityId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activities"] });
      queryClient.invalidateQueries({ queryKey: ["energy"] });
      queryClient.invalidateQueries({ queryKey: ["coach"] });
      queryClient.invalidateQueries({ queryKey: ["plan"] });
    },
  });
}

// ---- progress -------------------------------------------------------------------------------

/** Streak, Disciplina points, badges, mascot (see `training_plan/progress.py`). All
 * recomputed server-side from the history, the plan and the check-ins. */
export function useProgress(enabled = true) {
  return useQuery({
    queryKey: ["progress"],
    queryFn: ({ signal }) => apiGet<Progress>("/progress", undefined, signal),
    enabled,
    staleTime: LIVE_STALE_TIME,
  });
}

// ---- weekly summary -------------------------------------------------------------------------

/** `monday` null: the server's default week (the finished one Monday to Wednesday). */
export function useWeekSummary(monday: string | null, enabled = true) {
  return useQuery({
    queryKey: ["summary", "week", monday],
    queryFn: ({ signal }) => apiGet<WeekSummary>("/summary/week", monday ? { monday } : undefined, signal),
    enabled,
    staleTime: LIVE_STALE_TIME,
  });
}

export function useWeekSummaryNarrative(monday: string | null, enabled = true) {
  return useQuery({
    queryKey: ["summary", "narrative", monday],
    queryFn: ({ signal }) => apiGet<Narrative>("/summary/week/narrative", monday ? { monday } : undefined, signal),
    enabled,
    staleTime: 60 * 60_000,
  });
}

// ---- plan generation ------------------------------------------------------------------------

const GENERATE_PLAN_KEY = ["plan-generate"] as const;

/** Generation waits on a model and may retry it: well past the default request timeout. */
const GENERATE_TIMEOUT_MS = 4 * 60_000;

export interface GeneratePlanOptions {
  regenerateSkeleton?: boolean;
  mode?: "rebuild" | "augment" | "adapt_current";
  sports?: string[];
  userPrompt?: string | null;
  planId?: string | null;
}

/** Write the next weeks of the plan server-side (see `training_plan/plan_generator.py`),
 * then adopt the server's plan, so the new sessions show without a reload. Sessions the
 * user edited by hand are untouched by the server, so nothing local is lost. */
export function useGeneratePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: GENERATE_PLAN_KEY,
    mutationFn: (optionsOrRegenerate: boolean | GeneratePlanOptions = false) => {
      const opts: GeneratePlanOptions =
        typeof optionsOrRegenerate === "boolean"
          ? { regenerateSkeleton: optionsOrRegenerate }
          : optionsOrRegenerate;
      return apiPost<GeneratePlanResult>(
        "/plan/generate",
        {
          regenerate_skeleton: opts.regenerateSkeleton ?? false,
          mode: opts.mode ?? "rebuild",
          sports: opts.sports ?? ["running"],
          user_prompt: opts.userPrompt ?? null,
          plan_id: opts.planId ?? null,
        },
        undefined,
        GENERATE_TIMEOUT_MS
      );
    },
    onSuccess: async (result) => {
      // Only the generated window is taken from the server: an edit elsewhere in the plan
      // may still be on its way there, and adopting the whole plan would hide it.
      const { plan } = await apiGet<{ plan: PlanState | null }>("/plan");
      if (!plan) return;
      const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
      const inWindow = (s: TrainingSession) => s.date >= result.start && s.date <= result.end;
      applyPlanLocally(
        queryClient,
        current
          ? {
              ...current,
              sessions: [...current.sessions.filter((s) => !inWindow(s)), ...plan.sessions.filter(inWindow)].sort((a, b) =>
                a.date.localeCompare(b.date)
              ),
            }
          : plan
      );
      queryClient.invalidateQueries({ queryKey: ["plan-diff"] });
      queryClient.invalidateQueries({ queryKey: PLANS_LIST_KEY });
    },
  });
}

// ---- multi-plan management -----------------------------------------------------------------

export const PLANS_LIST_KEY = ["plans-list"] as const;

export function usePlanListQuery() {
  return useQuery({
    queryKey: PLANS_LIST_KEY,
    queryFn: () => apiGet<PlanListResponse>("/plan/list"),
    staleTime: 30_000,
  });
}

export function useTogglePlanActive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ planId, isActive, validationToken, acknowledgeInsufficientData }: { planId: string; isActive: boolean; validationToken?: string; acknowledgeInsufficientData?: boolean }) =>
      apiPost<{ plan_id: string; is_active: boolean }>(`/plan/${planId}/toggle-active`, { is_active: isActive, validation_token: validationToken, acknowledge_insufficient_data: acknowledgeInsufficientData }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: PLANS_LIST_KEY });
      const { plan } = await apiGet<{ plan: PlanState | null }>("/plan");
      applyPlanLocally(queryClient, plan);
      queryClient.invalidateQueries({ queryKey: ["plan-diff"] });
    },
  });
}

export function useDeletePlanById() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => apiDelete<{ ok: boolean; deleted_plan_id?: string }>(`/plan/${planId}`),
    onMutate: async (planId: string) => {
      await queryClient.cancelQueries({ queryKey: PLANS_LIST_KEY });
      const previous = queryClient.getQueryData<PlanListResponse>(PLANS_LIST_KEY);
      if (previous) {
        queryClient.setQueryData<PlanListResponse>(PLANS_LIST_KEY, {
          ...previous,
          plans: previous.plans.filter((p) => p.id !== planId),
        });
      }
      return { previous };
    },
    onError: (_err, _planId, context) => {
      if (context?.previous) {
        queryClient.setQueryData(PLANS_LIST_KEY, context.previous);
      }
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: PLANS_LIST_KEY });
      queryClient.invalidateQueries({ queryKey: ["plan-diff"] });
      queryClient.invalidateQueries({ queryKey: ["plan-state"] });
      queryClient.invalidateQueries({ queryKey: ["training-goals"] });
      apiGet<{ plan: PlanState | null }>("/plan")
        .then(({ plan }) => applyPlanLocally(queryClient, plan))
        .catch(() => {});
      nudgeGarminPush(queryClient);
    },
  });
}

/** The window the server will write: tomorrow to the Sunday of the week two weeks after
 * tomorrow's (`plan_generator.window_dates`). Shown before asking, so "sostituisce" has
 * dates attached, and used to hold those days still while they are rewritten; the result
 * then states the real window, cut at the race if there is one. */
export function generationWindow(): { start: string; end: string } {
  const start = shiftDateKey(toDateKey(new Date()), 1);
  const weekday = (new Date(`${start}T00:00:00`).getDay() + 6) % 7; // Monday 0
  return { start, end: shiftDateKey(start, 20 - weekday) };
}

/** Whether a day is being rewritten right now. A plan write to one of those days would
 * race the generation: the server would refuse the generation's write and recheck, but
 * an edit to a session the generation just replaced would 404 and be rolled back here --
 * so the screens that write hold still instead. */
export function useIsRewritten(): { rewriting: boolean; until: string; isRewritten: (day: string) => boolean } {
  const rewriting = useGenerationState().status === "pending";
  const { start, end } = generationWindow();
  return { rewriting, until: end, isRewritten: (day: string) => rewriting && day >= start && day <= end };
}

/** The latest generation, read from the mutation cache rather than a component's state:
 * the wait and the summary survive paging to another week or another tab and back, and
 * every screen can tell a generation is running. `dismiss` drops a finished one. */
export function useGenerationState() {
  const queryClient = useQueryClient();
  const mutations = useMutationState({
    filters: { mutationKey: GENERATE_PLAN_KEY },
    select: (mutation) => mutation,
  });
  const latest = mutations.at(-1) ?? null;
  const state = latest?.state;
  const options = state?.variables as boolean | GeneratePlanOptions | undefined;
  return {
    status: state?.status ?? "idle",
    planId: options && typeof options === "object" ? options.planId : undefined,
    startedAt: state?.submittedAt ?? 0,
    result: (state?.status === "success" ? state.data : null) as GeneratePlanResult | null,
    error: state?.status === "error" ? state.error : null,
    dismiss: () => {
      if (latest) queryClient.getMutationCache().remove(latest);
    },
  };
}

// ---- strava (read-only) --------------------------------------------------------------------

export function useStravaStatus() {
  return useQuery({
    queryKey: ["strava", "status"],
    queryFn: ({ signal }) => apiGet<StravaStatus>("/strava/status", undefined, signal),
  });
}

/** Name + photo of the connected Strava athlete: the app's preferred identity for the
 * avatar and the profile card (see `useAthleteIdentity`). */
export function useStravaAthlete(enabled = true) {
  return useQuery({
    queryKey: ["strava", "athlete"],
    queryFn: ({ signal }) => apiGet<AthleteProfile>("/strava/athlete", undefined, signal),
    enabled,
    staleTime: 60 * 60_000,
  });
}

export function useStravaAuthorize() {
  return useMutation({
    mutationFn: () => apiGet<{ authorize_url: string }>("/strava/authorize"),
  });
}

export function useConnectStrava() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => apiPost<{ connected: boolean }>("/strava/connect", { code }),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["strava", "status"] });
      const previous = queryClient.getQueryData<StravaStatus>(["strava", "status"]);
      queryClient.setQueryData<StravaStatus>(["strava", "status"], { connected: true });
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context) queryClient.setQueryData(["strava", "status"], context.previous);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["strava", "status"] });
      // A different athlete may be behind this token (the backend drops its own cached
      // answer for the same reason).
      queryClient.invalidateQueries({ queryKey: ["strava", "athlete"] });
    },
  });
}

export function useDisconnectStrava() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ connected: boolean }>("/strava/disconnect"),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["strava", "status"] });
      const previous = queryClient.getQueryData<StravaStatus>(["strava", "status"]);
      queryClient.setQueryData<StravaStatus>(["strava", "status"], { connected: false });
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context) queryClient.setQueryData(["strava", "status"], context.previous);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["strava", "status"] });
      queryClient.removeQueries({ queryKey: ["strava", "athlete"] });
    },
  });
}

/** One cache slot per calendar day, shared by the single and batch hooks below.
 *
 * A match *is* per-day: the batch endpoint keys its results by date too, and a plan has
 * one session per day. Keying it this way is what lets a detail screen reuse the match
 * Settimana already fetched instead of asking Strava again for the same activity. */
function stravaMatchKey(dateKey: string | null) {
  return ["strava", "match", dateKey] as const;
}

export function useStravaActivityMatch(session: TrainingSession | null, enabled: boolean) {
  return useQuery({
    queryKey: stravaMatchKey(session?.date ?? null),
    queryFn: ({ signal }) => apiPost<StravaActivityMatch>("/strava/activity-match", { session }, signal),
    enabled: enabled && !!session,
    staleTime: session ? rangeStaleTime(session.date) : LIVE_STALE_TIME,
  });
}

/** Batch version for a whole week's worth of sessions at once (Week/Today) -- one
 * request covering the full date range instead of one `useStravaActivityMatch` per
 * visible day, matching the batch endpoint's `find_activity_matches_for_range`.
 *
 * Each day's result is also written into that day's own cache slot, so tapping into a
 * day's detail finds its match already there. */
export function useStravaActivityMatches(sessions: TrainingSession[], enabled: boolean) {
  const queryClient = useQueryClient();
  // The last day these sessions cover: once it has passed, no new Strava activity can
  // land on any of them, so the answer is final.
  const lastDate = sessions.reduce((latest, session) => (session.date > latest ? session.date : latest), "");
  const query = useQuery({
    queryKey: ["strava", "matches", sessions.length ? planFingerprint(sessions) : null],
    queryFn: ({ signal }) =>
      apiPost<{ matches: Record<string, StravaActivityMatch> }>("/strava/activity-matches", { sessions }, signal),
    enabled: enabled && sessions.length > 0,
    staleTime: lastDate ? rangeStaleTime(lastDate) : LIVE_STALE_TIME,
    placeholderData: keepPreviousData,
  });

  const matches = query.data?.matches;
  useEffect(() => {
    if (!matches) return;
    for (const [dateKey, match] of Object.entries(matches)) {
      queryClient.setQueryData(stravaMatchKey(dateKey), match);
    }
  }, [matches, queryClient]);

  return query;
}

export function useShoes(enabled = true) {
  return useQuery({
    queryKey: ["strava", "shoes"],
    queryFn: ({ signal }) => apiGet<{ shoes: Shoe[] }>("/strava/shoes", undefined, signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

// ---- body metrics + fuelling (nutrition) --------------------------------------------------

/** Garmin's weight/height/age -- the settings "Il tuo corpo" card reads this directly,
 * and it's what a manual weight (store.ts) is offered in place of. */
export function useBodyMetrics() {
  return useQuery({
    queryKey: ["body", "metrics"],
    queryFn: ({ signal }) => apiGet<BodyMetrics>("/body/metrics", undefined, signal),
    staleTime: 5 * 60_000,
  });
}

/** Today's and tomorrow's carb/protein targets. `weightKg` is the manual override
 * (store.ts's `manualWeight`) when set, `undefined`/`null` otherwise -- omitting it
 * lets the backend fall back to Garmin, then to the 70 kg reference (see
 * `_resolve_weight` in routes_nutrition.py). The whole plan travels along, not just
 * today/tomorrow: the back-to-back-hard-days bump needs the day after tomorrow too. */
/** Everything a day's targets depend on is already in their query key -- the day, the
 * plan, the weight -- so the answer only goes stale when the *weight source* changes
 * behind the key (a fresh Garmin scale reading), which is a half-hour-scale event, not a
 * five-minute one. Past days never change at all. This is what stops /body and
 * /body/fuel re-asking for the same targets on every visit. */
function fuelStaleTime(date: string): number {
  return isPastDate(date) ? Infinity : 30 * 60_000;
}

/** `enabled` is not optional in practice: the plan is restored asynchronously, so a
 * screen that asks on its first render asks with an *empty* plan -- a full round-trip
 * (and, for the narrative, a paid model call) computed against "nothing scheduled",
 * immediately thrown away when the real plan lands under a different cache key. Callers
 * pass whatever tells them the plan has arrived. */
/** `sessionSlot` is when the session happens (see `useTrainingSlot`): every screen
 * asking for today's targets must pass the same one, or they read different plans. */
export function useFuelTargets(
  date: string,
  sessions: TrainingSession[],
  weightKg: number | null | undefined,
  enabled: boolean,
  sessionSlot: SessionSlot
) {
  return useQuery({
    queryKey: ["nutrition", "targets", date, weightKg ?? null, sessions.length ? planFingerprint(sessions) : null, sessionSlot],
    queryFn: ({ signal }) =>
      apiPost<FuelTargets>("/nutrition/targets", { date, sessions, weight_kg: weightKg ?? null, session_slot: sessionSlot }, signal),
    // Switching the slot is a new key; keep the previous plan on screen until the new
    // one lands instead of flashing the skeleton.
    placeholderData: keepPreviousData,
    enabled,
    staleTime: fuelStaleTime(date),
  });
}

/** The day's totals against its targets: in, or what is missing (see
 * `nutrition.compliance`). Refreshed with every meal logged (`invalidateNutrition`). */
export function useFuelStatus(date: string, weightKg: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["nutrition", "status", date, weightKg ?? null],
    queryFn: ({ signal }) =>
      apiGet<FuelStatus>("/nutrition/status", { date, weight_kg: weightKg != null ? String(weightKg) : undefined }, signal),
    enabled,
    staleTime: LIVE_STALE_TIME,
  });
}

/** One `today` target per date -- what the weekly history chart (screen E2) needs to
 * tell "in target" from "sotto" for each of the last seven days, since `/nutrition/
 * history` only returns what was actually eaten, never what was asked for. A fixed-
 * length array of `useQuery`-shaped configs, not a loop of `useFuelTargets` calls: the
 * rules of hooks forbid a variable number of hook calls, which is exactly what mapping
 * a hook over a dynamic date list would be. */
export function useFuelTargetsForDates(dates: string[], sessions: TrainingSession[], weightKg: number | null | undefined, enabled = true) {
  const fingerprint = sessions.length ? planFingerprint(sessions) : null;
  return useQueries({
    queries: dates.map((date) => ({
      enabled,
      queryKey: ["nutrition", "targets", date, weightKg ?? null, fingerprint] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiPost<FuelTargets>("/nutrition/targets", { date, sessions, weight_kg: weightKg ?? null }, signal),
      staleTime: fuelStaleTime(date),
    })),
  });
}

/** The model's phrasing of the same targets -- fetched separately so the fuel screen
 * paints from `advice` immediately and swaps in `narrative` if/when this lands (see
 * routes_nutrition.py's module docstring). Never fails: the response always carries a
 * sentence, template or model. */
export function useFuelNarrative(date: string, sessions: TrainingSession[], weightKg: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["nutrition", "narrative", date, weightKg ?? null, sessions.length ? planFingerprint(sessions) : null],
    queryFn: ({ signal }) =>
      apiPost<Narrative>("/nutrition/narrative", { date, sessions, weight_kg: weightKg ?? null }, signal),
    enabled,
    // The slowest thing on the screen: a language-model round-trip, three to eight
    // seconds of it. It is written over the day's targets and what has been eaten so
    // far, and `invalidateNutrition` drops it the moment either changes -- so there is
    // nothing for a short staleTime to catch, only a wait to re-pay.
    staleTime: fuelStaleTime(date),
  });
}

/** Starts the narrative's model call before its screen exists.
 *
 * Called on touch-down from the Corpo tab's fuel card: the sentence is the slowest
 * thing on /body/fuel and the only one the user waits for, and the few hundred
 * milliseconds between finger-down and the screen mounting are free. On tap, not on
 * mount, so a visit to Corpo that never opens Carburante costs nothing -- this is the
 * one query in the app that spends money per call. */
export function usePrefetchFuelNarrative() {
  const queryClient = useQueryClient();
  return (date: string, sessions: TrainingSession[], weightKg: number | null | undefined) => {
    queryClient.prefetchQuery({
      queryKey: ["nutrition", "narrative", date, weightKg ?? null, sessions.length ? planFingerprint(sessions) : null],
      queryFn: ({ signal }) =>
        apiPost<Narrative>("/nutrition/narrative", { date, sessions, weight_kg: weightKg ?? null }, signal),
      staleTime: fuelStaleTime(date),
    });
  };
}

export function useFoodDay(date: string) {
  return useQuery({
    queryKey: ["nutrition", "day", date],
    queryFn: ({ signal }) => apiGet<FoodDay>("/nutrition/day", { date }, signal),
    // Photographing or correcting a meal invalidates this key (`invalidateNutrition`),
    // so a day in the past has nothing left to tell us.
    staleTime: rangeStaleTime(date),
  });
}

export function useFoodHistory(days = 7, end?: string) {
  return useQuery({
    queryKey: ["nutrition", "history", days, end ?? null],
    queryFn: ({ signal }) => apiGet<FoodHistory>("/nutrition/history", { days: String(days), end }, signal),
    staleTime: LIVE_STALE_TIME,
  });
}

/** Every meal logged over a window -- the diary screen's one request, instead of a
 * `useFoodDay` per day on screen. */
export function useFoodEntries(days = 14, end?: string) {
  return useQuery({
    queryKey: ["nutrition", "entries", days, end ?? null],
    queryFn: ({ signal }) => apiGet<FoodEntries>("/nutrition/entries", { days: String(days), end }, signal),
    staleTime: LIVE_STALE_TIME,
  });
}

/** Everything a change to the food log makes untrue.
 *
 * The narrative is in here because it is written *over* the day's running totals ("hai
 * già preso 210 g"), so a new meal makes the sentence on screen wrong -- it used to sit
 * there unchanged until its five minutes were up, which was the one case where caching
 * it aggressively would have been visible. The server drops its own copy on the same
 * writes (`invalidate_nutrition`). */
function invalidateNutrition(queryClient: ReturnType<typeof useQueryClient>, date?: string) {
  queryClient.invalidateQueries({ queryKey: date ? ["nutrition", "day", date] : ["nutrition", "day"] });
  queryClient.invalidateQueries({ queryKey: ["nutrition", "history"] });
  queryClient.invalidateQueries({ queryKey: ["nutrition", "entries"] });
  queryClient.invalidateQueries({ queryKey: ["nutrition", "narrative"] });
  queryClient.invalidateQueries({ queryKey: ["nutrition", "status"] });
  queryClient.invalidateQueries({ queryKey: ["summary"] });
  queryClient.invalidateQueries({ queryKey: ["energy"] });
}

/** Estimate + store one plate. The entry is written server-side even when the model
 * can't read the photo (null macros, no confidence) -- the caller distinguishes that
 * case by `confidence == null` and routes to the manual-entry fallback (screen D4)
 * rather than treating it as a request failure. */
export function useLogPhoto() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, date, thumbnail }: { file: File; date: string; thumbnail?: Blob | null }) => {
      const form = new FormData();
      form.set("image", file);
      form.set("date", date);
      if (thumbnail) form.set("thumbnail", thumbnail, "thumbnail.jpg");
      return apiPostForm<FoodEntry>("/nutrition/photo", form);
    },
    onSuccess: (_entry, vars) => invalidateNutrition(queryClient, vars.date),
  });
}

/** Estimate + store one meal from a sentence the user typed. Same contract as
 * `useLogPhoto`: the row is written even when the model can't answer, and the caller
 * tells that case apart by `confidence == null`. */
export function useDescribeMeal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ text, date }: { text: string; date: string }) =>
      apiPost<FoodEntry>("/nutrition/describe", { text, date }),
    onSuccess: (_entry, vars) => invalidateNutrition(queryClient, vars.date),
  });
}

interface ManualEntryFields {
  description?: string | null;
  kcal?: number | null;
  carb_g?: number | null;
  protein_g?: number | null;
  fat_g?: number | null;
}

/** A patch may also change how much of the plate was eaten; the server rescales the
 * macros not sent alongside it (see `db.update_entry`). */
interface EntryPatchFields extends ManualEntryFields {
  portion?: number;
}

export function useAddManualEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ManualEntryFields & { date: string }) => apiPost<FoodEntry>("/nutrition/entry", payload),
    onSuccess: (_entry, vars) => invalidateNutrition(queryClient, vars.date),
  });
}

/** A correction (screen E1) or the manual fallback after a failed estimate (screen
 * D4) -- both patch the same entry and both mark it `corrected`. */
export function useUpdateEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...fields }: EntryPatchFields & { id: number }) =>
      apiPatch<FoodEntry>(`/nutrition/entry/${id}`, fields),
    onSuccess: () => invalidateNutrition(queryClient),
  });
}

export function useDeleteEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete<{ deleted: boolean }>(`/nutrition/entry/${id}`),
    onSuccess: () => invalidateNutrition(queryClient),
  });
}

export function useRetireShoe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (gearId: string) => apiPost<{ id: string; retired: boolean }>(`/strava/shoes/${gearId}/retire`),
    onMutate: async (gearId) => {
      await queryClient.cancelQueries({ queryKey: ["strava", "shoes"] });
      const previous = queryClient.getQueryData<{ shoes: Shoe[] }>(["strava", "shoes"]);
      queryClient.setQueryData<{ shoes: Shoe[] } | undefined>(["strava", "shoes"], (old) =>
        old ? { shoes: old.shoes.map((s) => (s.id === gearId ? { ...s, retired: true } : s)) } : old
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context) queryClient.setQueryData(["strava", "shoes"], context.previous);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["strava", "shoes"] });
    },
  });
}

export function useUnretireShoe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (gearId: string) => apiPost<{ id: string; retired: boolean }>(`/strava/shoes/${gearId}/unretire`),
    onMutate: async (gearId) => {
      await queryClient.cancelQueries({ queryKey: ["strava", "shoes"] });
      const previous = queryClient.getQueryData<{ shoes: Shoe[] }>(["strava", "shoes"]);
      queryClient.setQueryData<{ shoes: Shoe[] } | undefined>(["strava", "shoes"], (old) =>
        old ? { shoes: old.shoes.map((s) => (s.id === gearId ? { ...s, retired: false } : s)) } : old
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context) queryClient.setQueryData(["strava", "shoes"], context.previous);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["strava", "shoes"] });
    },
  });
}

// ---- the plan on Garmin (automatic push, see training_plan/garmin_push.py) ----------------------

export interface GarminPushSession {
  session_id: string;
  date: string;
  title: string;
  status: "ok" | "pending" | "failed";
  error: string | null;
  removing?: boolean;
}

export interface GarminPushStatus {
  running: boolean;
  run_error: string | null;
  counts: { ok: number; pending: number; failed: number };
  sessions: GarminPushSession[];
}

export const GARMIN_PUSH_KEY = ["garmin-push"] as const;

/** Which plan sessions reached Garmin Connect. The watch syncs separately. */
export function useGarminPushStatus(enabled = true) {
  return useQuery({
    queryKey: GARMIN_PUSH_KEY,
    queryFn: ({ signal }) => apiGet<GarminPushStatus>("/garmin/push/status", undefined, signal),
    enabled,
    staleTime: 30_000,
    refetchInterval: (query) => {
      const data = query.state.data;
      return data && (data.running || data.counts.pending > 0) ? 4_000 : false;
    },
  });
}

export function useRetryGarminPush() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ started: boolean }>("/garmin/push/run", {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: GARMIN_PUSH_KEY }),
  });
}

/** After a plan write: the server is already pushing, so show it and start polling. */
function nudgeGarminPush(queryClient: ReturnType<typeof useQueryClient>): void {
  queryClient.invalidateQueries({ queryKey: GARMIN_PUSH_KEY });
}

/** A save that failed used to revert silently, which reads as "my change vanished".
 * Screens listen for this and say so (see GarminPushBar). */
export const SAVE_FAILED_EVENT = "passo:save-failed";
function reportSaveFailed(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SAVE_FAILED_EVENT));
}

// ---- v2 profile: athlete data, settings, records, stats, credits, account (D9) --------------

const ATHLETE_PROFILE_KEY = ["profile", "athlete"] as const;
const SETTINGS_KEY = ["settings"] as const;
const RECORDS_KEY = ["profile", "records"] as const;
const PROFILE_STATS_KEY = ["profile", "stats"] as const;
const CREDITS_KEY = ["credits"] as const;

/** The onboarding answers (`GET /profile/athlete`); `data.athlete` is null until given. */
export function useAthleteProfile() {
  return useQuery({
    queryKey: ATHLETE_PROFILE_KEY,
    queryFn: ({ signal }) => apiGet<AthleteDataResponse>("/profile/athlete", undefined, signal),
    staleTime: 10 * 60_000,
  });
}

/** Replace the onboarding answers as a whole (`PUT /profile/athlete`). A 422 `ApiError`
 * carries the validation message. */
export function useSaveAthleteProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: AthleteDataInput) => apiPut<AthleteDataResponse>("/profile/athlete", data),
    onSuccess: (saved) => queryClient.setQueryData(ATHLETE_PROFILE_KEY, saved),
  });
}

/** `GET /settings`: always a full object (server defaults when never saved). */
export function useSettings() {
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: ({ signal }) => apiGet<UserSettings>("/settings", undefined, signal),
    staleTime: 10 * 60_000,
  });
}

/** `PATCH /settings` with only what changed. Optimistic: the toggle moves at once and
 * goes back if the server refuses. */
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: UserSettingsPatch) => apiPatch<UserSettings>("/settings", patch),
    onMutate: async (patch: UserSettingsPatch) => {
      await queryClient.cancelQueries({ queryKey: SETTINGS_KEY });
      const before = queryClient.getQueryData<UserSettings>(SETTINGS_KEY);
      if (before) {
        queryClient.setQueryData<UserSettings>(SETTINGS_KEY, {
          ...before,
          ...patch,
          notifications: { ...before.notifications, ...patch.notifications },
        });
      }
      return { before };
    },
    onError: (_error, _patch, context) => {
      if (context?.before) queryClient.setQueryData(SETTINGS_KEY, context.before);
    },
    onSuccess: (saved) => queryClient.setQueryData(SETTINGS_KEY, saved),
  });
}

/** Best 5 km / 10 km / half / marathon (`GET /profile/records`); each null when none. */
export function useRecords() {
  return useQuery({
    queryKey: RECORDS_KEY,
    queryFn: ({ signal }) => apiGet<PersonalRecords>("/profile/records", undefined, signal),
    staleTime: 30 * 60_000,
  });
}

/** Profile header: km and runs this year, week streak (`GET /profile/stats`). */
export function useProfileStats() {
  return useQuery({
    queryKey: PROFILE_STATS_KEY,
    queryFn: ({ signal }) => apiGet<ProfileStats>("/profile/stats", undefined, signal),
    staleTime: LIVE_STALE_TIME,
  });
}

/** AI credits left (`GET /credits`). Refreshed after every AI session edit; a plan credit
 * is charged when the background generation finishes, so this stays short-lived. */
export function useCredits() {
  return useQuery({
    queryKey: CREDITS_KEY,
    queryFn: ({ signal }) => apiGet<Credits>("/credits", undefined, signal),
    staleTime: 30_000,
  });
}

/** `DELETE /account` with the confirmation phrase. On success everything this browser
 * holds for the account is cleared; signing out and leaving the screen is the caller's
 * (so it can show the confirmation first). A 409 `ApiError` means the caller is the last
 * admin; a 422 means the phrase was wrong. */
export function useDeleteAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (confirm: "ELIMINA") => apiDelete<DeleteAccountResult>("/account", undefined, { confirm }),
    onSuccess: () => clearLocalAccountData(queryClient),
  });
}
