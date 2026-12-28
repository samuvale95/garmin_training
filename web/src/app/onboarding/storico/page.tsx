"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { HistoryRead, useOnboarding } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

/** The watch history is read (Stage, run rig). */
export default function Page() {
  const router = useRouter();
  const reach = useOnboarding((s) => s.reach);
  const next = useCallback(() => {
    reach("strava");
    router.replace("/onboarding/strava");
  }, [reach, router]);
  return (
    <OnboardingRoute>
      <HistoryRead onContinue={next} />
    </OnboardingRoute>
  );
}
