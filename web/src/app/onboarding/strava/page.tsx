"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { StravaConnect, stepLabel, useOnboarding } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

/** Passo 3 di 5, optional: Strava (mock-up `strava`). */
export default function Page() {
  const router = useRouter();
  const reach = useOnboarding((s) => s.reach);
  useEffect(() => reach("strava"), [reach]);
  return (
    <OnboardingRoute>
      <StravaConnect
        track="onboarding.strava"
        sub={stepLabel(3)}
        back="/onboarding/orologio"
        returnTo="/onboarding/obiettivo"
        onLater={() => {
          reach("obiettivo");
          router.push("/onboarding/obiettivo");
        }}
      />
    </OnboardingRoute>
  );
}
