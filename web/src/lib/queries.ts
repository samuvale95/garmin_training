"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { keepPreviousData, useMutation, useMutationState, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPatch, apiPost, apiPostForm, apiPut } from "./apiClient";
import { ApiError, requireDeletedAccount } from "./apiFailure";
import { discardLegacyPlan, legacyPlanStatus } from "./legacyPlan";
import { usePassoStore } from "./store";
import { useSyncFlowStore } from "./syncFlowStore";
import { describeError } from "./errorText";
import { notify } from "./notice";
import { checkMoveAfterwards } from "./moveWarnings";
import { sessionPatch } from "./sessionPatch";
import { markCalendarWritten, refreshCalendar } from "./calendarCache";
import { clearTrackingQueue, suspendTracking } from "./tracker";
import { CACHE_OWNER_KEY, preserveLegacyPlan, purgeStorage } from "./storageKeys";
import { forgetThisDevice } from "./push";
import { signOut } from "./auth";
import { useGarminConfirmation } from "@/components/GarminConfirmation";
import { confirmGarminMutation, requireGarminDeletions, requireGarminMove } from "./garminMutation";
import { useOnboarding } from "@/components/v2/onboarding/onboardingStore";
import { currentDayKey, useTodayKey } from "./today";
import { doesSport, planFamily } from "./plannedActivities";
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
  AdaptationResponse,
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
  PassoOutcome,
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
  ServerPlan,
  McpScope,
  McpTokenCreated,
  McpTokenMeta,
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
import { withEditedActivity } from "./manualActivity";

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
  return dateKey < shiftDateKey(currentDayKey(), -PAST_RANGE_MARGIN_DAYS);
}

/** `Infinity` for a range that has ended, the live default otherwise. */
function rangeStaleTime(end: string): number {
  return isPastDate(end) ? Infinity : LIVE_STALE_TIME;
}

// ---- plan / sessions (the database is the source; see usePlanQuery below) ------------------

/** The plan's own cache key. Deliberately *not* `["plan", ...]`-prefixed: the diff and
 * the sync job used to share that prefix, so any `invalidateQueries({queryKey:["plan"]})`
 * would have blown away the plan alongside them. */
const PLAN_KEY = ["plan-state"] as const;
const ALL_PROGRAMS_PLAN_KEY = [...PLAN_KEY, "all-programs"] as const;

/** Read-only mirror of the last active calendar, one per account: what an offline start
 * shows. Nothing is ever sent back to the server from here. */
const MIRROR_PREFIX = "passo-plan:v2:";
export const QUERY_CACHE_KEY = "passo-query-cache";

export interface PlanState {
  yamlText: string;
  sessions: TrainingSession[];
  filename: string | null;
  importedAt: string | null;
  /** The race this plan is written for, when it states one (see `RaceGoal`). */
  goal?: RaceGoal | null;
  planId?: string;
  planName?: string;
  isActive?: boolean;
  sports?: string[];
}

function toPlanState(plan: ServerPlan): PlanState {
  return {
    yamlText: plan.yaml_text ?? "",
    sessions: plan.sessions ?? [],
    filename: plan.filename ?? null,
    importedAt: plan.imported_at ?? null,
    goal: plan.goal ?? null,
    planId: plan.id,
    planName: plan.name,
    isActive: plan.is_active,
    sports: plan.sports,
  };
}

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

function writeMirror(owner: string, plan: PlanState | null): void {
  if (!mayPersist()) return;
  try {
    if (plan) localStorage.setItem(MIRROR_PREFIX + owner, JSON.stringify({ activeCalendar: plan }));
    else localStorage.removeItem(MIRROR_PREFIX + owner);
  } catch {
    // Storage full or blocked: the app works without the offline copy.
  }
}

/** Whose data this tab is holding: `undefined` until `AuthGate` has checked, so no plan
 * is read or shown before the previous account's caches are gone. */
let cacheOwner: string | null | undefined;
const cacheOwnerListeners = new Set<() => void>();

function subscribeCacheOwner(onChange: () => void): () => void {
  cacheOwnerListeners.add(onChange);
  return () => cacheOwnerListeners.delete(onChange);
}

export function useCacheOwner(): string | null | undefined {
  return useSyncExternalStore(subscribeCacheOwner, () => cacheOwner, () => undefined);
}

/** Whether this tab may still write account data in the browser: not once the account
 * has left the device, here or in another tab. */
export function mayPersist(): boolean {
  try {
    return !!cacheOwner && localStorage.getItem(CACHE_OWNER_KEY) === cacheOwner;
  } catch {
    return false;
  }
}

/** What this tab holds in memory on behalf of the account. */
function clearAccountMemory(queryClient: ReturnType<typeof useQueryClient>): void {
  queryClient.clear();
  const initial = usePassoStore.getInitialState();
  usePassoStore.setState({ ...initial, prefs: { ...initial.prefs, menoMovimento: usePassoStore.getState().prefs.menoMovimento } });
  useOnboarding.getState().reset();
  useSyncFlowStore.getState().clear();
  clearTrackingQueue();
}

/** Drops everything the browser holds on behalf of an account: only the device's own
 * choices stay (see storageKeys.ts). Needs no network. */
function clearAccountCaches(queryClient: ReturnType<typeof useQueryClient>, { keepAuth }: { keepAuth: boolean }): void {
  preserveLegacyPlan(localStorage);
  clearAccountMemory(queryClient); // the stores can now safely write their defaults back
  try {
    purgeStorage(localStorage, { keepAuth });
    purgeStorage(sessionStorage, { keepAuth });
  } catch {
    // Storage blocked: there is nothing stored to remove.
  }
}

/** Called by `AuthGate` once the signed-in account is known (`null`: signed out).
 *
 * - another account than the one this device or this tab held: all of it goes first;
 * - signed out on purpose (the owner mark is gone, here or in another tab): the same;
 * - session expired (the mark is still there): the server answers go, what was being typed
 *   waits for the same account to sign in again. */
export function claimCacheOwner(queryClient: ReturnType<typeof useQueryClient>, owner: string | null): void {
  if (typeof window !== "undefined") {
    preserveLegacyPlan(localStorage);
    const stored = localStorage.getItem(CACHE_OWNER_KEY);
    const tab = sessionStorage.getItem(CACHE_OWNER_KEY);
    if (owner) {
      if ((stored && stored !== owner) || (!stored && tab && tab !== owner)) clearAccountCaches(queryClient, { keepAuth: true });
      else if (tab && tab !== owner) {
        // Another tab already made the device this account's: only this tab is behind.
        clearAccountMemory(queryClient);
        purgeStorage(sessionStorage, { keepAuth: true });
      }
      localStorage.setItem(CACHE_OWNER_KEY, owner);
      sessionStorage.setItem(CACHE_OWNER_KEY, owner);
      suspendTracking(false);
    } else if (!stored && (tab || cacheOwner)) {
      clearAccountCaches(queryClient, { keepAuth: false });
    } else if (cacheOwner) {
      queryClient.clear();
      localStorage.removeItem(QUERY_CACHE_KEY);
    }
  }
  if (cacheOwner !== owner) {
    cacheOwner = owner;
    for (const listener of cacheOwnerListeners) listener();
  }
}

let leavingAccount: Promise<void> | null = null;
let deletedDuringLeave = false;

/** Logout and account deletion clear the session and the browser's account data. */
export function useLeaveAccount() {
  const queryClient = useQueryClient();
  return useCallback(({ accountDeleted = false }: { accountDeleted?: boolean } = {}): Promise<void> => {
    deletedDuringLeave ||= accountDeleted;
    if (leavingAccount) return leavingAccount;
    const owner = localStorage.getItem(CACHE_OWNER_KEY);
    leavingAccount = (async () => {
      preserveLegacyPlan(localStorage);
      if (!deletedDuringLeave) await forgetThisDevice();
      // Remove the marker and caches before signing out so other tabs also clear their data.
      localStorage.removeItem(CACHE_OWNER_KEY);
      clearAccountCaches(queryClient, { keepAuth: true });
      suspendTracking(true);
      await Promise.all([
        signOut({ local: deletedDuringLeave }),
        deletedDuringLeave ? forgetThisDevice({ accountDeleted: true }) : undefined,
      ]);
      const newOwner = localStorage.getItem(CACHE_OWNER_KEY);
      if (!newOwner || newOwner === owner) purgeStorage(localStorage, { keepAuth: false });
      purgeStorage(sessionStorage, { keepAuth: false });
      window.location.replace(deletedDuringLeave ? "/login?account=eliminato" : "/login");
    })().catch((error: unknown) => {
      leavingAccount = null;
      deletedDuringLeave = false;
      throw error;
    });
    return leavingAccount;
  }, [queryClient]);
}

/** The active calendar, read from `GET /plan?only_active=true`. It lives in the TanStack Query cache like
 * every other piece of app data; the per-account mirror paints it at once on the next
 * start and is all there is offline.
 *
 * `isHydrated` means "we know whether there is a plan": the server answered, or the
 * mirror holds one. A failed or offline read leaves it false (with `isError` set), so an
 * account is never mistaken for a new one. */
export function usePlanQuery(enabled = true) {
  const queryClient = useQueryClient();
  const owner = useCacheOwner();

  // In an effect, not `initialData`: the server render has no localStorage, and seeding
  // synchronously would make the hydration render disagree with it.
  useEffect(() => {
    if (!enabled || !owner || queryClient.getQueryData(PLAN_KEY) !== undefined) return;
    // Older mirrors include paused sessions, so only restore a snapshot of the active calendar.
    const mirrored = readJson<{ activeCalendar: PlanState }>(MIRROR_PREFIX + owner)?.activeCalendar;
    if (mirrored) queryClient.setQueryData<PlanState | null>(PLAN_KEY, mirrored, { updatedAt: 0 });
  }, [queryClient, enabled, owner]);

  const query = useQuery({
    enabled: enabled && !!owner,
    queryKey: PLAN_KEY,
    queryFn: async ({ signal }): Promise<PlanState | null> => {
      const { plan } = await apiGet<{ plan: ServerPlan | null }>("/plan", { only_active: "true" }, signal);
      const next = plan ? toPlanState(plan) : null;
      if (owner && owner === cacheOwner) writeMirror(owner, next);
      return next;
    },
    staleTime: 30_000,
    gcTime: Infinity,
    // The calendar also changes outside this window (an assistant over MCP, the phone):
    // coming back to the app reads it again.
    refetchOnWindowFocus: "always",
  });

  return { ...query, isHydrated: query.data !== undefined };
}

/** Program management and duplicate checks for recovery also need paused sessions. */
export function useAllProgramsPlan(enabled = true, requireFresh = false) {
  const owner = useCacheOwner();
  return useQuery({
    queryKey: ALL_PROGRAMS_PLAN_KEY,
    enabled: enabled && !!owner,
    queryFn: async ({ signal }): Promise<PlanState | null> => {
      const { plan } = await apiGet<{ plan: ServerPlan | null }>("/plan", undefined, signal);
      return plan ? toPlanState(plan) : null;
    },
    staleTime: 30_000,
    refetchOnMount: requireFresh ? "always" : true,
  });
}

/** Read the plan again after the server confirmed a write. Also refetches it when no
 * screen is showing it, so the next one does not start from the old answer. */
export function refreshPlan(queryClient: ReturnType<typeof useQueryClient>): Promise<void> {
  // Which activity ticks which session off depends on the plan.
  void queryClient.invalidateQueries({ queryKey: ["activities"] });
  return queryClient.invalidateQueries({ queryKey: PLAN_KEY, refetchType: "all" });
}

function applyPlanLocally(queryClient: ReturnType<typeof useQueryClient>, next: PlanState | null): void {
  queryClient.setQueryData<PlanState | null>(PLAN_KEY, next);
}

/** «Ripristina questo dispositivo»: clears what this browser holds for the account. Server
 * data and connections stay, and so do the sign-in and the device's own choices. */
export function useResetAllLocalData() {
  const queryClient = useQueryClient();
  return () => {
    const owner = cacheOwner;
    clearAccountCaches(queryClient, { keepAuth: true });
    if (owner) localStorage.setItem(CACHE_OWNER_KEY, owner);
  };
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
      queryClient.invalidateQueries();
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
  if (plan) return { goal: plan.isActive === false ? null : plan.goal ?? null, isLoading: false };
  return { goal: standalone.data?.goal ?? null, isLoading: enabled && standalone.isLoading };
}

// ---- one session at a time (see training_plan/plan_store.py) ------------------------------
//
// The server owns the plan: each session has an id and its own endpoint, so an edit here
// never rewrites sessions this tab did not touch -- the AI writing next week while this
// tab edits today can no longer undo each other. The quick actions are optimistic: the
// cache changes at once, a failed request puts back exactly the session it was about, and
// a confirmed one is followed by a fresh read of the plan.

function contentOf(session: TrainingSession) {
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
  replace: (session: TrainingSession | undefined) => TrainingSession | null,
  insert = false,
): void {
  const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
  if (!current) return;
  const exists = current.sessions.some((s) => s.id === id);
  if (!exists && !insert) return;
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

    return apiPatch<TrainingSession>(`/plan/sessions/${id}`, sessionPatch(before, after))
      .then((saved) => {
        replaceSessionLocally(queryClient, id, () => saved);
        void refreshPlan(queryClient);
        nudgeGarminPush(queryClient);
        return true;
      })
      .catch((error: unknown) => {
        replaceSessionLocally(queryClient, id, () => before);
        reportSaveFailed(error);
        return false;
      });
  };
}

/** Adds a session (the undo of a removal, `/coach/plan` prescriptions) and returns its
 * id at once -- chosen here, so the caller can navigate before the request returns. */
export function useAddSession() {
  const queryClient = useQueryClient();
  return (session: TrainingSession): string => {
    const id = crypto.randomUUID();
    if (!queryClient.getQueryData<PlanState | null>(PLAN_KEY)) {
      applyPlanLocally(queryClient, { yamlText: "", sessions: [], filename: null, importedAt: new Date().toISOString() });
    }
    const created: TrainingSession = { ...session, id, origin: "manual", locked: true };
    replaceSessionLocally(queryClient, id, () => created, true);

    apiPost<TrainingSession>("/plan/sessions", { ...createBody(created), plan_id: session.plan_id, id })
      .then((saved) => {
        replaceSessionLocally(queryClient, id, () => saved);
        void refreshPlan(queryClient);
        nudgeGarminPush(queryClient);
      })
      .catch((error: unknown) => {
        replaceSessionLocally(queryClient, id, () => null);
        reportSaveFailed(error);
      });
    return id;
  };
}

/** Everything `POST /plan/sessions` keeps (`PATCH` takes only `contentOf`). The server
 * knows two priorities: anything else is left to its default. */
function createBody(session: TrainingSession) {
  return {
    ...contentOf(session),
    priority: session.priority === "key" ? "key" : "flexible",
    min_duration_minutes: session.min_duration_minutes ?? null,
    pool_length_m: session.pool_length_m ?? null,
    short_variant: session.short_variant ?? null,
    is_short_active: session.is_short_active ?? false,
  };
}

/** Awaited save for editors: success only once the server has answered. A retry of the
 * same new session reuses its id, so it can't be saved twice. */
export function useSavePlanSession() {
  const queryClient = useQueryClient();
  const attempt = useRef<{ key: string; id: string } | null>(null);
  return useMutation({
    // Without network the save fails and says so, instead of waiting in silence. A new
    // session keeps the same id on the next try, so trying again cannot duplicate it.
    networkMode: "always",
    mutationFn: async ({ id, session, planId, acknowledge }: { id?: string; session: TrainingSession; planId?: string; acknowledge?: boolean }) => {
      if (id) {
        const before = queryClient.getQueryData<PlanState | null>(PLAN_KEY)?.sessions.find((s) => s.id === id);
        return apiPatch<TrainingSession>(`/plan/sessions/${id}`, sessionPatch(before, session));
      }
      let target = planId ?? session.plan_id;
      if (!target) {
        // Without a target the server files it under "default", a second program next to
        // the one the user is following: aim at an active one instead.
        const { plans } = await queryClient.fetchQuery({ queryKey: PLANS_LIST_KEY, queryFn: () => apiGet<PlanListResponse>("/plan/list"), staleTime: 30_000 });
        const active = plans.filter((p) => p.is_active);
        target = (active.find((p) => p.id === "default") ?? active[0])?.id;
      }
      const body = { ...createBody(session), plan_id: target };
      const key = JSON.stringify(body);
      if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
      return apiPost<TrainingSession>("/plan/sessions", { ...body, id: attempt.current.id, acknowledge_insufficient_data: acknowledge });
    },
    onSuccess: async () => {
      attempt.current = null;
      queryClient.invalidateQueries({ queryKey: PLANS_LIST_KEY });
      queryClient.invalidateQueries({ queryKey: ["plan-diff"] });
      nudgeGarminPush(queryClient);
      await refreshPlan(queryClient);
    },
  });
}

export function useRemoveSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const result = await apiDelete<{ ok: boolean; warning?: string | null }>(`/plan/sessions/${id}`);
      if (!result.ok) throw new Error("Non sono riuscito a cancellare la seduta.");
      return result;
    },
    onSuccess: ({ warning }, id) => {
      replaceSessionLocally(queryClient, id, () => null);
      const garmin = queryClient.getQueryData<GarminStatus>(["garmin", "status"]);
      if (warning && (garmin?.connected || garmin?.needs_reconnect)) {
        notify({ message: warning, action: { label: "Vedi l’orologio", href: "/profile/orologio" }, tone: "warn" });
      }
      void refreshPlan(queryClient);
      void queryClient.invalidateQueries({ queryKey: PLANS_LIST_KEY });
      nudgeGarminPush(queryClient);
    },
  });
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
        void refreshPlan(queryClient);
        nudgeGarminPush(queryClient);
      })
      .catch((error: unknown) => {
        replaceSessionLocally(queryClient, id, () => before);
        reportSaveFailed(error);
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

export function useGarminStatus(requireFresh = false) {
  return useQuery({
    queryKey: ["garmin", "status"],
    queryFn: ({ signal }) => apiGet<GarminStatus>("/garmin/status", undefined, signal),
    // Only a cooldown changes by itself; everything else invalidates this query.
    refetchInterval: (query) => (query.state.data?.cooldown_active ? 10_000 : false),
    // A background job can change it too: look again on the way back to the app.
    refetchOnWindowFocus: true,
    refetchOnMount: requireFresh ? "always" : true,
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

/** The plan-vs-calendar diff, content comparison included. The server compares the
 * database with Garmin: `sessions` only keys the cache, it is never sent.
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
    queryFn: ({ signal }) => apiPost<PlanDiff>("/plan/diff", { check_content: true }, signal),
    enabled: !!sessions,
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
    void refreshCalendar(queryClient);
    void refreshGarminStatus(queryClient);
  }, [queryClient]);
}

/** Send what the database holds to Garmin Connect. No sessions travel in the request. */
export function useStartSync() {
  return useMutation({
    mutationFn: () => apiPost<{ job_id: string }>("/plan/sync", {}),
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

/** One workout of the calendar, for the screens opened on it. A cached week that does not
 * hold it may predate a move, so it is only missing once the week has been read again since
 * this screen opened: until then `looking`, and `unreadable` when that read cannot be made. */
export function useCalendarWorkout(date: string, find: (workout: ScheduledWorkout) => boolean, enabled = true) {
  const query = useWorkoutsForDate(date, enabled);
  const workout = query.workouts.find(find) ?? null;
  const [openedAt] = useState(() => Date.now());
  const wanted = enabled && !!date && !workout;
  const { refetch, isPending, isFetching, isError, isPaused, dataUpdatedAt } = query;
  const outdated = dataUpdatedAt < openedAt;
  const needsRead = wanted && outdated && !isPending && !isFetching && !isError && !isPaused;
  useEffect(() => {
    if (needsRead) void refetch();
  }, [needsRead, refetch]);
  const unreadable = wanted && !isFetching && (isError || isPaused);
  const looking = wanted && !unreadable && (isPending || outdated);
  return { ...query, workout, looking, unreadable };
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

/** A Garmin calendar action that hit a Passo session changed the database first: read the
 * plan again, and say so when Garmin has yet to follow. */
function followPassoChange(queryClient: ReturnType<typeof useQueryClient>, outcomes: PassoOutcome[]): Promise<void> {
  const changed = outcomes.filter((outcome) => outcome.passo_session_id);
  if (!changed.length) return Promise.resolve();
  const warning = changed.find((outcome) => outcome.warning)?.warning;
  if (warning) notify({ message: warning, action: { label: "Vedi l’orologio", href: "/profile/orologio" }, tone: "warn" });
  void queryClient.invalidateQueries({ queryKey: GARMIN_PUSH_KEY });
  void queryClient.invalidateQueries({ queryKey: PLANS_LIST_KEY });
  return refreshPlan(queryClient);
}

export function useApplyDeletion() {
  const queryClient = useQueryClient();
  const confirm = useGarminConfirmation("delete");
  return useMutation({
    /** `toldSessionIds`: the Passo sessions the screen already said would leave the plan. */
    mutationFn: async ({ workouts, toldSessionIds }: { workouts: ScheduledWorkout[]; toldSessionIds?: string[] }) => {
      markCalendarWritten();
      const result = await confirmGarminMutation(
        ({ external, sessions }) => apiPost<{ results: DeleteResult[] }>("/garmin/deletions/apply", { workouts, confirm_external_ids: external, confirm_passo_session_ids: sessions }),
        confirm,
        toldSessionIds,
      );
      if (!result) return result;
      // Before the per-entry check: what left Passo has left it, whatever Garmin said about the rest.
      for (const { passo_session_id: id } of result.results) {
        if (id) replaceSessionLocally(queryClient, id, () => null);
      }
      void followPassoChange(queryClient, result.results);
      return requireGarminDeletions(workouts, result.results);
    },
    onSettled: (result, error) => {
      if (result || error) void refreshCalendar(queryClient);
    },
  });
}

export function useRescheduleWorkout() {
  const queryClient = useQueryClient();
  const confirm = useGarminConfirmation("move");
  return useMutation({
    mutationFn: async ({ workout, newDate }: { workout: ScheduledWorkout; newDate: string }) => {
      markCalendarWritten();
      const result = await confirmGarminMutation(
        ({ external, sessions }) => apiPost<RescheduleResult>("/garmin/workouts/reschedule", { workout, new_date: newDate, confirm_external_ids: external, confirm_passo_session_ids: sessions }),
        confirm,
      );
      return result && requireGarminMove(result);
    },
    onSuccess: (result, { workout, newDate }) => {
      const id = result?.passo_session_id;
      if (!result || !id) return;
      const from = queryClient.getQueryData<PlanState | null>(PLAN_KEY)?.sessions.find((s) => s.id === id)?.date;
      // The warning sheet answers through the plan: it opens once the moved session is in it.
      void followPassoChange(queryClient, [result]).then(() => checkMoveAfterwards(id, from ?? workout.date, newDate));
    },
    // Also after a failure: Garmin may have done part of the move.
    onSettled: (result, error) => {
      if (result || error) void refreshCalendar(queryClient);
    },
  });
}

// ---- body insights (read-only) -------------------------------------------------------------

export function useBodyToday() {
  // The day is in the key: after midnight yesterday's readiness is not today's.
  const today = useTodayKey();
  return useQuery({
    queryKey: ["body", "today", today],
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
  await refreshPlan(queryClient);
  queryClient.invalidateQueries({ queryKey: ["plan-diff"] });
  queryClient.invalidateQueries({ queryKey: ["progress"] });
}

/** The pending proposal, or the adaptation applied today (see `plan_adaptation.py`). */
export function useAdaptation(enabled = true) {
  return useQuery({
    queryKey: ADAPTATION_KEY,
    queryFn: ({ signal }) => apiGet<AdaptationResponse>("/plan/adaptation", undefined, signal),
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
      apiPost<AdaptationResponse>("/plan/adaptation/check", undefined, undefined, ADAPTATION_TIMEOUT_MS),
    onSuccess: async (result) => {
      if (result.adaptation) {
        queryClient.setQueryData(ADAPTATION_KEY, result);
        if (result.adaptation.status === "applied") await adoptServerPlan(queryClient);
      } else if (result.notice) {
        queryClient.invalidateQueries({ queryKey: ADAPTATION_KEY });
      }
    },
  });
  return useCallback(
    (force = false) => {
      const today = currentDayKey();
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
export function useStoredActivities(start: string, end: string, enabled = true, requireFresh = false) {
  return useQuery({
    queryKey: ["activities", start, end],
    queryFn: ({ signal }) => apiGet<{ activities: StoredActivity[] }>("/activities", { start, end }, signal),
    enabled,
    staleTime: requireFresh ? 0 : rangeStaleTime(end),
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

/** Everything worked out from the recorded workouts: which session is done, the day's
 * energy, history, records, statistics, load and fuelling. */
function refreshAfterActivity(queryClient: ReturnType<typeof useQueryClient>): void {
  void refreshPlan(queryClient);
  for (const queryKey of [
    ["energy"], ["coach"], ["plan"], ["progress"], ["summary"], ["nutrition"],
    ["profile", "level"], ["profile", "records"], ["profile", "stats"],
    ["body", "fitness-fatigue"], ["body", "correlations"], ["body", "readiness"],
  ]) void queryClient.invalidateQueries({ queryKey });
}

/** Show an edit at once in every list already read, also if the refresh cannot get through. */
function moveCachedActivity(queryClient: ReturnType<typeof useQueryClient>, saved: StoredActivity): void {
  for (const [queryKey, data] of queryClient.getQueriesData<{ activities: StoredActivity[] }>({ queryKey: ["activities"] })) {
    if (!data) continue;
    const [, start, end] = queryKey as [string, string, string];
    queryClient.setQueryData(queryKey, { ...data, activities: withEditedActivity(data.activities, start, end, saved) });
  }
}

export function useCreateManualActivity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ManualActivityIn) =>
      apiPost<{ activity: StoredActivity }>("/activities/manual", payload),
    onSuccess: () => refreshAfterActivity(queryClient),
  });
}

export function useUpdateManualActivity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ activityId, payload }: { activityId: number; payload: ManualActivityIn }) =>
      apiPut<{ activity: StoredActivity }>(`/activities/manual/${activityId}`, payload),
    onSuccess: async ({ activity }) => {
      // A read still in flight may carry the old version.
      await queryClient.cancelQueries({ queryKey: ["activities"] });
      moveCachedActivity(queryClient, activity);
      refreshAfterActivity(queryClient);
    },
  });
}

export function useDeleteManualActivity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (activityId: number) =>
      apiDelete<{ ok: boolean }>(`/activities/manual/${activityId}`),
    onSuccess: () => refreshAfterActivity(queryClient),
    onError: (error) => {
      // Already gone (another device, another tab): say so and drop it from the screens.
      if (!(error instanceof ApiError) || error.status !== 404) return;
      notify({ message: error.message, action: null, tone: "warn" });
      refreshAfterActivity(queryClient);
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

export interface GeneratePlanOptions {
  regenerateSkeleton?: boolean;
  mode?: "rebuild" | "augment" | "adapt_current";
  sports?: string[];
  userPrompt?: string | null;
  planId?: string | null;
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
      apiPost<{ plan: ServerPlan }>(`/plan/${planId}/toggle-active`, { is_active: isActive, validation_token: validationToken, acknowledge_insufficient_data: acknowledgeInsufficientData }),
    onMutate: () => ({ owner: cacheOwner }),
    onSuccess: async (_result, { planId, isActive }, context) => {
      if (context?.owner !== cacheOwner) return;
      await queryClient.cancelQueries({ queryKey: PLAN_KEY });
      if (context?.owner !== cacheOwner) return;
      if (!isActive) {
        const current = queryClient.getQueryData<PlanState | null>(PLAN_KEY);
        const plans = queryClient.getQueryData<PlanListResponse>(PLANS_LIST_KEY);
        if (current) {
          const allPaused = plans && plans.active_plan_ids.every((id) => id === planId);
          const next = {
            ...current,
            isActive: allPaused ? false : current.isActive,
            sessions: current.sessions.filter((session) => (session.plan_id ?? "default") !== planId),
          };
          applyPlanLocally(queryClient, next);
          if (cacheOwner) writeMirror(cacheOwner, next);
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: PLANS_LIST_KEY }),
        refreshPlan(queryClient),
        queryClient.invalidateQueries({ queryKey: ["plan-diff"] }),
        queryClient.invalidateQueries({ queryKey: ["summary", "week"] }),
        queryClient.invalidateQueries({ queryKey: ["progress"] }),
        queryClient.invalidateQueries({ queryKey: ADAPTATION_KEY }),
      ]);
      // Pausing or reactivating a program changes what the watch should hold.
      nudgeGarminPush(queryClient);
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
      queryClient.invalidateQueries({ queryKey: ["training-goals"] });
      void refreshPlan(queryClient);
      nudgeGarminPush(queryClient);
    },
  });
}

/** The window the server will write: tomorrow to the Sunday of the week two weeks after
 * tomorrow's (`plan_generator.window_dates`). Shown before asking, so "sostituisce" has
 * dates attached, and used to hold those days still while they are rewritten; the result
 * then states the real window, cut at the race if there is one. */
export function generationWindow(): { start: string; end: string } {
  const start = shiftDateKey(currentDayKey(), 1);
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
    mutationFn: ({ code, state }: { code: string; state: string }) =>
      apiPost<{ connected: boolean }>("/strava/connect", { code, state }),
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

/** One cache slot per calendar day and sport family, shared by the single and batch hooks
 * below: a detail screen reuses the match Settimana already fetched, and two sports of one
 * day never read each other's. */
function stravaMatchKey(dateKey: string | null, family: string | null) {
  return ["strava", "match", dateKey, family] as const;
}

export function useStravaActivityMatch(session: TrainingSession | null, enabled: boolean) {
  return useQuery({
    queryKey: stravaMatchKey(session?.date ?? null, session ? planFamily(session.sport) : null),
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
    for (const session of sessions) {
      const match = matches[session.date];
      const family = planFamily(session.sport);
      // The batch answers one match per day: another sport's says nothing about this one.
      if (match && (!match.matched || !match.family || doesSport(match.family, session.sport))) {
        queryClient.setQueryData(stravaMatchKey(session.date, family), match);
      }
    }
    // Only a new answer is written: `sessions` is the list it was asked with, or newer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

/** The weight behind the food targets, in order: typed in «Peso», the watch, «Dati
 * personali». `sentKg` is what the nutrition calls need to be told: the server already
 * reads the watch by itself, and knows nothing about the other two. */
export function useFuelWeight() {
  const typed = usePassoStore((s) => s.manualWeight)?.weightKg ?? null;
  const metrics = useBodyMetrics();
  const athlete = useAthleteProfile();
  const watch = metrics.data?.weight_kg ?? null;
  const profile = athlete.data?.athlete?.weight_kg ?? null;
  const sentKg = typed ?? (metrics.isSuccess && watch == null ? profile : null) ?? undefined;
  const source = typed != null ? ("typed" as const) : watch != null ? ("watch" as const) : profile != null ? ("profile" as const) : null;
  return { kg: typed ?? watch ?? profile, source, typed, sentKg, metrics };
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

async function refreshGarminStatus(queryClient: ReturnType<typeof useQueryClient>) {
  const queryKey = ["garmin", "status"];
  await queryClient.cancelQueries({ queryKey });
  await queryClient.invalidateQueries({ queryKey });
}

function isPushing(status: GarminPushStatus | undefined): boolean {
  return !!status && (status.running || status.counts.pending > 0);
}

/** Which plan sessions reached Garmin Connect. The watch syncs separately. */
export function useGarminPushStatus(enabled = true, requireFresh = false) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: GARMIN_PUSH_KEY,
    queryFn: async ({ signal }) => {
      const before = queryClient.getQueryData<GarminPushStatus>(GARMIN_PUSH_KEY);
      const next = await apiGet<GarminPushStatus>("/garmin/push/status", undefined, signal);
      // The push has just finished writing: the calendar read while it ran is out of date.
      if (isPushing(before) && !isPushing(next)) void refreshCalendar(queryClient);
      if ((before?.running && !next.running) || before?.counts.ok !== next.counts.ok) {
        void refreshGarminStatus(queryClient);
      }
      return next;
    },
    enabled,
    staleTime: 30_000,
    refetchOnMount: requireFresh ? "always" : true,
    refetchInterval: (query) => (isPushing(query.state.data) ? 4_000 : false),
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
  void refreshCalendar(queryClient);
  void refreshGarminStatus(queryClient);
}

/** A save that failed used to revert silently, which reads as "my change vanished".
 * Screens listen for this and say so (see GarminPushBar). */
function reportSaveFailed(error: unknown): void {
  const { message, action } = describeError(error, "Controlla la connessione e riprova.");
  notify({ message: `Modifica non salvata. ${message}`, action, tone: "danger" });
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
    // The version read is required: without it the server refuses to overwrite a profile.
    mutationFn: (data: AthleteDataInput & { expected_updated_at: string | null }) => apiPut<AthleteDataResponse>("/profile/athlete", data),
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
  const leave = useLeaveAccount();
  return useMutation({
    mutationFn: async (confirm: "ELIMINA") => {
      const owner = cacheOwner;
      const result = requireDeletedAccount(await apiDelete<DeleteAccountResult>("/account", undefined, { confirm }));
      if (localStorage.getItem(CACHE_OWNER_KEY) === owner) preserveLegacyPlan(localStorage);
      if (legacyPlanStatus(localStorage, owner) === "owned") discardLegacyPlan(localStorage);
      return result;
    },
    onSuccess: () => leave({ accountDeleted: true }),
  });
}

// ---- MCP personal tokens (Claude, Codex, Gemini), shared with Impostazioni -----------------

const MCP_TOKENS_KEY = ["mcp-tokens"] as const;

export function useMcpTokens(enabled = true) {
  return useQuery({
    queryKey: MCP_TOKENS_KEY,
    queryFn: ({ signal }) => apiGet<{ tokens: McpTokenMeta[] }>("/settings/mcp-tokens", undefined, signal),
    enabled,
  });
}

/** The answer carries the plaintext token: `gcTime: 0` drops it with the screen, and
 * mutations are never persisted. Keep it in component state only. */
export function useCreateMcpToken() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (body: { label: string; scopes: McpScope[]; expires_at?: string | null }) =>
      apiPost<McpTokenCreated>("/settings/mcp-tokens", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MCP_TOKENS_KEY }),
  });
}

export function useRevokeMcpToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ revoked: boolean; id: string }>(`/settings/mcp-tokens/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MCP_TOKENS_KEY }),
  });
}
