"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Tag } from "@/components/v2";
import { AppStartStage } from "@/components/v2/global-states";
import { DEV_TEST_LOGIN } from "@/lib/devTestUser";
import { useSession } from "@/lib/auth";
import { resetPlanHydration } from "@/lib/queries";

const LOGIN_PATH = "/login";

// Local-dev escape hatch, mirrors `DEV_AUTH_BYPASS_USER_ID` on the backend (see
// `api/auth.py`): with no Supabase project configured yet, there's no session to
// gate on, so skip straight to the app instead of stranding every screen behind
// a login button that can't work.
const DEV_BYPASS = process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === "1";

/** Gates every route behind a Supabase session -- the backend rejects every call without
 * one. Signed out → /login (mock-up `benvenuto`); signed in on /login → `/`, which does
 * the first-run routing (onboarding for a new account, Oggi for one with a plan).
 *
 * `loading` and "definitely signed out" render differently, or a signed-in user would
 * flash the login screen on every reload: while undecided, the app-start loader (mock-up
 * `avvio`) shows, fading in only if the check lasts.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { session, loading } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const onLoginPage = pathname === LOGIN_PATH;
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (loading) return;
    const currentUserId = session?.user?.id ?? null;
    if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== currentUserId) {
      resetPlanHydration();
    }
    prevUserIdRef.current = currentUserId;
  }, [loading, session]);

  useEffect(() => {
    if (DEV_BYPASS || loading || pathname.startsWith("/dev/")) return;
    if (!session && !onLoginPage) router.replace(LOGIN_PATH);
    if (session && onLoginPage) router.replace("/");
  }, [loading, session, onLoginPage, router, pathname]);

  // The dev galleries (/dev/kit, /dev/screens) exist only in development (notFound() in
  // production) and read no account data, so they are reachable without a session.
  if (DEV_BYPASS || pathname.startsWith("/dev/")) return <>{children}</>;

  const decided = !loading && (session ? !onLoginPage : onLoginPage);
  if (!decided) return <AppStartStage />;

  return (
    <>
      {DEV_TEST_LOGIN && session?.access_token.startsWith("dev-test:") && (
        <div style={{ position: "fixed", top: 6, right: 6, zIndex: 50, pointerEvents: "none", opacity: 0.85 }}>
          <Tag tone="warn">Utente di prova</Tag>
        </div>
      )}
      {children}
    </>
  );
}
