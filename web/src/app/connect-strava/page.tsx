"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, LineArt } from "@/components/v2";
import { AppErrorState, ScreenSkeleton } from "@/components/v2/global-states";
import { OnboardingFrame } from "@/components/v2/onboarding/OnboardingFrame";
import { STRAVA_RETURN_KEY } from "@/components/v2/onboarding/StravaConnect";
import { apiGet } from "@/lib/apiClient";
import { describeError } from "@/lib/errorText";
import { safeConnectionReturn } from "@/lib/settings";
import { useScreenReady } from "@/lib/useScreenReady";

function ConnectStravaContent() {
  useScreenReady(true);
  const back = safeConnectionReturn(useSearchParams().get("from"), "/profile/collegamenti");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function start() {
    setPending(true);
    setError(null);
    try {
      // This GET issues a one-time credential and must go directly to the API.
      const { authorize_url } = await apiGet<{ authorize_url: string }>("/strava/authorize");
      try {
        localStorage.setItem(STRAVA_RETURN_KEY, back); // the callback may open in another tab
      } catch {
        // Use the default return destination if browser storage is unavailable.
      }
      window.location.assign(authorize_url);
    } catch (failure) {
      setError(failure);
      setPending(false);
    }
  }

  return (
    <OnboardingFrame track="connect-strava" title="Collega Strava" back={back}
      art={<LineArt name="avvio" size={120} />}
      lead="Passo usa Strava per confrontare le corse e tenere il conto della distanza delle scarpe."
      foot={<>
        {!error && <Button onClick={start} busy={pending} busyLabel="Apro Strava…">Continua con Strava</Button>}
        <Button variant="ghost" href={back}>Annulla</Button>
      </>}>
      {!!error && <AppErrorState title="Collegamento interrotto" body={describeError(error, "Non riesco ad aprire Strava.").message} onRetry={start} />}
    </OnboardingFrame>
  );
}

export default function ConnectStravaPage() {
  return <Suspense fallback={<ScreenSkeleton variant="forma" />}><ConnectStravaContent /></Suspense>;
}
