"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/v2";
import { WatchConnect, stepLabel, useOnboarding } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

/** Passo 3 di 5: the watch (mock-up `garmin` + `garmin_2fa`). Connected → its history is
 * read (/onboarding/storico); without a watch the flow goes on to Strava. */
export default function Page() {
  const router = useRouter();
  const reach = useOnboarding((s) => s.reach);
  return (
    <OnboardingRoute>
      <WatchConnect
        track="onboarding.orologio"
        sub={stepLabel(3)}
        back="/onboarding/come-corri"
        onConnected={() => {
          reach("storico");
          router.push("/onboarding/storico");
        }}
        secondary={
          <Button
            variant="ghost"
            data-track="onboarding.orologio.skip"
            onClick={() => {
              reach("strava");
              router.push("/onboarding/strava");
            }}
          >
            Continua senza orologio
          </Button>
        }
      />
    </OnboardingRoute>
  );
}
