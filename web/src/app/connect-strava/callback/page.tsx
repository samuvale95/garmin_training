"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Stage } from "@/components/v2";
import { STRAVA_RETURN_KEY } from "@/components/v2/onboarding/StravaConnect";
import { AppErrorState } from "@/components/v2/global-states";
import { ApiError } from "@/lib/apiClient";
import { safeReturnHref } from "@/lib/navigation";
import { useConnectStrava } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

/** Where to land: the route stored before leaving for Strava (the first run or the
 * screen that opened /connect-strava), else Impostazioni. */
function returnHref(): string {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STRAVA_RETURN_KEY);
    localStorage.removeItem(STRAVA_RETURN_KEY);
  } catch {
    /* default below */
  }
  if (stored && /^\/onboarding\/[a-z-]+$/.test(stored)) return stored;
  return safeReturnHref(stored, "/settings");
}

/** Strava redirects here with `?code=` (or `?error=access_denied`). The code is exchanged
 * server-side (POST /strava/connect), then the user goes back where they started. */
function StravaCallback() {
  const router = useRouter();
  const params = useSearchParams();
  const connect = useConnectStrava();
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState("/settings");
  const attempted = useRef(false);
  useScreenReady(!!error || connect.isSuccess || connect.isError);

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    const back = returnHref();
    setTarget(back);
    const code = params.get("code");
    if (params.get("error") || !code) {
      router.replace(back);
      return;
    }
    connect
      .mutateAsync(code)
      .then(() => router.replace(back))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Non sono riuscito a completare il collegamento con Strava."));
  }, [params, connect, router]);

  if (error) {
    return (
      <div style={{ minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
        <AppErrorState
          title="Strava non è collegato"
          body={error}
          onRetry={() => router.replace("/connect-strava")}
          secondary={
            <Button variant="ghost" href={target} data-track="connect-strava.callback.back">
              Più tardi
            </Button>
          }
        />
      </div>
    );
  }
  return <Stage kicker="Strava" steps={["Collego l'account"]} step={0} progress={null} rig="run" />;
}

export default function StravaCallbackPage() {
  return (
    <Suspense fallback={null}>
      <StravaCallback />
    </Suspense>
  );
}
