"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Stage } from "@/components/v2";
import { STRAVA_RETURN_KEY } from "@/components/v2/onboarding/StravaConnect";
import { AppErrorState } from "@/components/v2/global-states";
import { apiPost } from "@/lib/apiClient";
import { safeConnectionReturn, withConnectionReturn } from "@/lib/settings";
import { useScreenReady } from "@/lib/useScreenReady";

const FALLBACK = "/profile/collegamenti";

function returnHref(): string {
  let stored: string | null = null;
  try {
    stored = sessionStorage.getItem(STRAVA_RETURN_KEY) ?? localStorage.getItem(STRAVA_RETURN_KEY);
    sessionStorage.removeItem(STRAVA_RETURN_KEY);
    localStorage.removeItem(STRAVA_RETURN_KEY);
  } catch {
    // Use the default return destination.
  }
  if (stored === "/onboarding" || (stored && /^\/onboarding\/[a-z-]+$/.test(stored))) return stored;
  return safeConnectionReturn(stored, FALLBACK);
}

export default function StravaCallbackPage() {
  const router = useRouter();
  const client = useQueryClient();
  const [failure, setFailure] = useState<{ error: unknown; back: string } | null>(null);
  const attempted = useRef(false);
  useScreenReady(failure !== null);

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    const back = returnHref();
    const { pathname, searchParams } = new URL(window.location.href);
    const code = searchParams.get("code");
    const state = searchParams.get("state");
    window.history.replaceState(window.history.state, "", pathname);
    if (searchParams.get("error")) {
      router.replace(back);
    } else if (!code || !state) {
      Promise.resolve().then(() => setFailure({ error: new Error("Autorizzazione incompleta"), back }));
    } else {
      apiPost<{ connected: boolean }>("/strava/connect", { code, state })
        .then(async () => {
          await client.invalidateQueries({ queryKey: ["strava"] });
          router.replace(back);
        })
        .catch((error: unknown) => setFailure({ error, back }));
    }
  }, [router, client]);

  if (failure) {
    const retry = failure.back.startsWith("/onboarding") ? failure.back : withConnectionReturn("/connect-strava", failure.back);
    return (
      <AppErrorState title="Collegamento Strava interrotto" error={failure.error}
        body="Apri una nuova autorizzazione per riprovare."
        onRetry={() => router.replace(retry)}
        secondary={<Button variant="ghost" href={failure.back}>Torna indietro</Button>} />
    );
  }
  return <Stage kicker="Strava" steps={["Collego l’account"]} step={0} progress={null} rig="run" />;
}
