/** LOCAL-ONLY throwaway users, so the whole new-user flow can be walked through as a
 * brand-new account. Needs the dev server (`NODE_ENV === "development"`), the opt-in
 * `NEXT_PUBLIC_DEV_TEST_LOGIN=1`, and the backend started with `PASSO_DEV_TEST_USERS=1`.
 *
 * Both flags are inlined at build time, so in a production bundle `DEV_TEST_LOGIN` is the
 * literal `false` and everything guarded by it is dead-code eliminated. */
export const DEV_TEST_LOGIN =
  process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_DEV_TEST_LOGIN === "1";

const KEY = "passo_dev_test_user";

/** The fake user's uuid, or null (always null outside the dev opt-in). */
export function devTestUserId(): string | null {
  if (!DEV_TEST_LOGIN || typeof window === "undefined") return null;
  const id = localStorage.getItem(KEY);
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ? id : null;
}

export function devTestToken(): string | null {
  const id = devTestUserId();
  return id ? `dev-test:${id}` : null;
}

/** Wipes everything the previous account left on this device, so onboarding starts at zero. */
function clearLocalState(): void {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("passo") && key !== KEY) localStorage.removeItem(key);
  }
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith("passo")) sessionStorage.removeItem(key);
  }
}

/** A fresh user on every call: new uuid, clean local state, then a hard navigation to `/`. */
export function signInAsNewTestUser(): void {
  if (!DEV_TEST_LOGIN) return;
  clearLocalState();
  localStorage.setItem(KEY, crypto.randomUUID());
  window.location.href = "/";
}

/** Drops the fake session and the local state it created. */
export function clearDevTestSession(): void {
  if (!DEV_TEST_LOGIN || typeof window === "undefined") return;
  if (localStorage.getItem(KEY) === null) return;
  localStorage.removeItem(KEY);
  clearLocalState();
}
