"use client";

import { markSessionLost } from "./storedForm";
import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { DEV_TEST_LOGIN, clearDevTestSession, devTestToken, devTestUserId } from "./devTestUser";
import { supabase } from "./supabaseClient";

export interface SessionState {
  session: Session | null;
  /** True until the first `getSession()` resolves -- before that, "no session" and
   * "haven't checked yet" look identical and must not be treated the same (same
   * distinction `usePlanQuery`'s `isHydrated` draws for localStorage). */
  loading: boolean;
}

/** The current Supabase session, kept live via `onAuthStateChange` (fires on sign-in,
 * sign-out, and token refresh) so every component reading it re-renders together --
 * no separate polling, no risk of one screen believing a stale answer. */
export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>({ session: null, loading: true });

  useEffect(() => {
    let active = true;
    const testId = devTestUserId();
    if (DEV_TEST_LOGIN && testId) {
      const testSession = {
        access_token: `dev-test:${testId}`,
        user: { id: `dev-test-${testId}`, email: `dev-test-${testId.slice(0, 8)}@example.invalid` },
      } as unknown as Session;
      Promise.resolve().then(() => {
        if (active) setState({ session: testSession, loading: false });
      });
      return () => {
        active = false;
      };
    }
    const devToken = typeof window !== "undefined" ? localStorage.getItem("passo_dev_token") : null;
    if (devToken) {
      const mockSession = {
        access_token: devToken,
        user: { id: "dev-athlete", email: "dev@passo.app" },
      } as unknown as Session;
      Promise.resolve().then(() => {
        if (active) setState({ session: mockSession, loading: false });
      });
      return () => {
        active = false;
      };
    }

    supabase.auth.getSession().then(({ data }) => {
      if (active) setState({ session: data.session, loading: false });
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      markSessionLost(!session);
      if (active) setState({ session, loading: false });
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  return state;
}

/** The bearer token for the current Supabase session, or `null` when signed out --
 * read by `apiClient.ts` on every request. */
export async function getAccessToken(): Promise<string | null> {
  if (DEV_TEST_LOGIN) {
    const testToken = devTestToken();
    if (testToken) return testToken;
  }
  if (typeof window !== "undefined") {
    const devToken = localStorage.getItem("passo_dev_token");
    if (devToken) return devToken;
  }
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export function signInDev(): void {
  if (typeof window !== "undefined") {
    localStorage.setItem("passo_dev_token", "dev-athlete");
    window.location.href = "/today";
  }
}

export async function signInWithGoogle(): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin },
  });
  if (error) throw error;
}

/** Longest the way out waits on the server. */
const SIGN_OUT_TIMEOUT_MS = 5_000;

/** Ends the session. It never fails and never hangs, so it works without network: the
 * caller removes the stored token whatever the server managed to hear. */
export async function signOut({ local = false } = {}): Promise<void> {
  clearDevTestSession();
  await Promise.race([
    supabase.auth.signOut(local ? { scope: "local" } : undefined).catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, SIGN_OUT_TIMEOUT_MS)),
  ]);
  if (typeof window !== "undefined") {
    localStorage.removeItem("passo_dev_token");
  }
}

/** The server says the session is over while the browser still holds it: drop it here, so
 * `AuthGate` asks to sign in again. Not a logout: what was being typed stays. */
export async function expireSession(): Promise<void> {
  markSessionLost(true);
  await supabase.auth.signOut({ scope: "local" }).catch(() => {});
  if (localStorage.getItem("passo_dev_token")) {
    localStorage.removeItem("passo_dev_token");
    window.location.reload();
  }
}
