"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useIsRestoring, useQueryClient } from "@tanstack/react-query";
import { GarminConfirmation } from "@/components/GarminConfirmation";
import { Button, Sheet, Tag } from "@/components/v2";
import { AppStartStage } from "@/components/v2/global-states";
import { DEV_TEST_LOGIN } from "@/lib/devTestUser";
import { useSession } from "@/lib/auth";
import { loginHref, takeLoginReturn } from "@/lib/navigation";
import { onDeletedAccount } from "@/lib/apiClient";
import { discardLegacyPlan, hasUnownedLegacyPlan, legacyPlanStatus } from "@/lib/legacyPlan";
import { claimCacheOwner, useCacheOwner, useLeaveAccount } from "@/lib/queries";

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
  const queryClient = useQueryClient();
  // Not before the persisted cache is back, or it would come in after being cleared.
  const restoring = useIsRestoring();
  const userId = session?.user?.id ?? (DEV_BYPASS ? "dev-bypass" : null);
  const owner = useCacheOwner();
  const leave = useLeaveAccount();
  const leaving = useRef(false);

  useEffect(() => onDeletedAccount(() => {
    if (leaving.current) return;
    leaving.current = true;
    void leave({ accountDeleted: true }).catch(() => { leaving.current = false; });
  }), [leave]);

  useEffect(() => {
    if (loading || restoring) return;
    claimCacheOwner(queryClient, userId);
  }, [loading, restoring, userId, queryClient]);

  useEffect(() => {
    if (DEV_BYPASS || loading || pathname.startsWith("/dev/")) return;
    if (!session) {
      // The page left behind is where signing in brings back to.
      if (!onLoginPage) router.replace(loginHref(window.location.pathname + window.location.search));
      return;
    }
    // After the claim: another account's way back has been dropped with the rest.
    if (owner !== userId) return;
    const back = takeLoginReturn(onLoginPage ? window.location.search : "");
    if (back) router.replace(back);
    else if (onLoginPage) router.replace("/");
  }, [loading, session, owner, userId, onLoginPage, router, pathname]);

  // The dev galleries (/dev/kit, /dev/screens) exist only in development (notFound() in
  // production) and read no account data, so they are reachable without a session.
  if (DEV_BYPASS || pathname.startsWith("/dev/")) return <GarminConfirmation key={userId}>{children}</GarminConfirmation>;

  // A signed-in screen also waits until the caches are known to be this account's.
  const decided = !loading && (session ? !onLoginPage && owner === userId : onLoginPage);
  if (!decided) return <AppStartStage />;

  return (
    <GarminConfirmation key={userId}>
      {DEV_TEST_LOGIN && session?.access_token.startsWith("dev-test:") && (
        <div style={{ position: "fixed", top: 6, right: 6, zIndex: 50, pointerEvents: "none", opacity: 0.85 }}>
          <Tag tone="warn">Utente di prova</Tag>
        </div>
      )}
      {children}
      {userId && <LegacyPlanOnSwitch key={userId} owner={userId} />}
    </GarminConfirmation>
  );
}

function LegacyPlanOnSwitch({ owner }: { owner: string }) {
  const leave = useLeaveAccount();
  const [closed, setClosed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const hidden = legacyPlanStatus(localStorage, owner) === "hidden";
  const unowned = hasUnownedLegacyPlan(localStorage);

  return (
    <Sheet open={hidden && !closed} title="Copia locale di un vecchio piano" onClose={() => { if (!leaving) setClosed(true); }}>
      {confirmDelete ? (
        <>
          <p>La copia verrà eliminata da questo dispositivo. L’operazione è definitiva.</p>
          <Button onClick={() => {
            if (legacyPlanStatus(localStorage, owner) === "hidden") discardLegacyPlan(localStorage);
            setClosed(true);
          }}>Elimina la copia</Button>
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Annulla</Button>
        </>
      ) : (
        <>
          <p>{unowned ? "Puoi scaricare la copia dalla schermata di accesso." : "Per scaricare la copia, torna all’account a cui appartiene."}</p>
          <Button variant="secondary" busy={leaving} onClick={() => {
            setLeaving(true);
            void leave().catch(() => setLeaving(false));
          }}>{unowned ? "Esci per scaricare la copia" : "Esci per accedere all’account precedente"}</Button>
          <Button variant="ghost" disabled={leaving} onClick={() => setConfirmDelete(true)}>Elimina la copia</Button>
          <Button variant="ghost" disabled={leaving} onClick={() => setClosed(true)}>Decidi più tardi</Button>
        </>
      )}
    </Sheet>
  );
}
