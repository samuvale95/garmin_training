/** Every key the app writes in the browser, classified in one place, and the clean-up that
 * follows from the classification. `storageKeys.test.ts` reads the sources and fails when
 * something is written under a key that is not listed here. */

export type KeyKind =
  /** A choice about this device: survives logout, account deletion and a change of user. */
  | "device"
  /** The device store: only its device choices survive (see `deviceOnly`). */
  | "mixed"
  /** Belongs to an account: nothing of it stays behind. */
  | "account"
  /** A pre-database plan, removed only through the recovery controls. */
  | "legacy"
  /** The sign-in itself: removed on the way out, kept when a new account takes the device. */
  | "auth";

export interface StorageKey {
  key: string;
  /** The key is only the start of the real one (`passo-moment:<what>`). */
  prefix?: boolean;
  kind: KeyKind;
}

export const DEVICE_STORE_KEY = "passo-device-state";
export const LEGACY_PLAN_KEY = "passo-plan";
export const LEGACY_EMBEDDED_KEY = "passo-plan:embedded";
export const LEGACY_OWNER_KEY = "passo-plan-owner";
export const CACHE_OWNER_KEY = "passo-cache-owner";

export const STORAGE_KEYS: readonly StorageKey[] = [
  // Theme, the usage-statistics opt-out (forgetting it would switch collection back on for
  // whoever comes next) and the dismissed install banner.
  { key: "passo-theme", kind: "device" },
  { key: "passo-tracking", kind: "device" },
  { key: "passo_pwa_dismissed", kind: "device" },
  { key: "passo-chart-intro", kind: "device" }, // Oggi's chart has shown how it is read
  { key: DEVICE_STORE_KEY, kind: "mixed" },

  { key: "passo-query-cache", kind: "account" },
  { key: "passo-calendar-written", kind: "account" },
  { key: CACHE_OWNER_KEY, kind: "account" },
  { key: "passo-plan:v2:", prefix: true, kind: "account" },
  { key: LEGACY_PLAN_KEY, kind: "legacy" },
  { key: LEGACY_EMBEDDED_KEY, kind: "legacy" },
  { key: LEGACY_OWNER_KEY, kind: "legacy" },
  { key: "passo-onboarding", kind: "account" }, // the single draft of earlier releases
  { key: "passo-onboarding:", prefix: true, kind: "account" }, // one for each answer
  { key: "passo-adaptation-checked", kind: "account" },
  { key: "passo-events-queue", kind: "account" },
  { key: "passo-events-budget", kind: "account" },
  { key: "passo-haptics", kind: "account" }, // mirrors the account's `/settings`
  { key: "passo-strava-return", kind: "account" },
  { key: "passo-login-return", kind: "account" },
  { key: "passo-today-shape", kind: "account" },
  { key: "passo-moment:", prefix: true, kind: "account" },
  { key: "passo-festa-", prefix: true, kind: "account" },
  { key: "passo-keep-session-", prefix: true, kind: "account" },
  { key: "passo-su-misura", prefix: true, kind: "account" },
  { key: "passo-new:", prefix: true, kind: "account" },
  { key: "passo-editor:", prefix: true, kind: "account" },
  { key: "passo-program-wizard:", prefix: true, kind: "account" },
  { key: "passo-form:", prefix: true, kind: "account" },
  { key: "passo.return-history", kind: "account" },

  { key: "sb-", prefix: true, kind: "auth" }, // written by the Supabase client
  { key: "passo_dev_token", kind: "auth" },
  { key: "passo_dev_test_user", kind: "auth" },
];

export function kindOf(key: string): KeyKind | null {
  const exact = STORAGE_KEYS.find((entry) => !entry.prefix && entry.key === key);
  if (exact) return exact.kind;
  return STORAGE_KEYS.find((entry) => entry.prefix && key.startsWith(entry.key))?.kind ?? null;
}

/** The device store with everything but the device's own choices dropped. */
function deviceOnly(raw: string | null): string | null {
  try {
    const less = (JSON.parse(raw ?? "null") as { state?: { prefs?: { menoMovimento?: unknown } } } | null)?.state?.prefs?.menoMovimento;
    return less === true ? JSON.stringify({ state: { prefs: { menoMovimento: true } }, version: 0 }) : null;
  } catch {
    return null;
  }
}

/** Older releases also kept a plan inside the mixed Zustand store. Copy it before
 * Zustand writes new preferences or the account cleanup reduces that store. */
export function preserveLegacyPlan(storage: Storage): void {
  let embedded: unknown;
  try {
    embedded = JSON.parse(storage.getItem(DEVICE_STORE_KEY) ?? "null")?.state?.plan;
  } catch {
    // The device store is unreadable.
  }
  if (embedded && !storage.getItem(LEGACY_EMBEDDED_KEY)) {
    const raw = JSON.stringify(embedded);
    if (raw !== storage.getItem(LEGACY_PLAN_KEY)) storage.setItem(LEGACY_EMBEDDED_KEY, raw);
  }
  if (storage.getItem(LEGACY_PLAN_KEY) || storage.getItem(LEGACY_EMBEDDED_KEY)) {
    const owner = storage.getItem(CACHE_OWNER_KEY);
    if (storage.getItem(LEGACY_OWNER_KEY) === null) storage.setItem(LEGACY_OWNER_KEY, owner ?? "");
  }
}

/** Removes from one storage (local or session) everything that is not the device's.
 * A key of ours that nobody classified goes too. `keepAuth`: another account is already
 * signed in, so its session must stay. */
export function purgeStorage(storage: Storage, { keepAuth }: { keepAuth: boolean }): void {
  preserveLegacyPlan(storage);
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((key): key is string => key !== null);
  for (const key of keys) {
    const kind = kindOf(key) ?? (key.startsWith("passo") ? "account" : null);
    if (kind === "account" || (kind === "auth" && !keepAuth)) storage.removeItem(key);
    else if (kind === "mixed") {
      const kept = deviceOnly(storage.getItem(key));
      if (kept) storage.setItem(key, kept);
      else storage.removeItem(key);
    }
  }
}
