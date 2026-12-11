"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { HistoryImport, useOnboarding } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

/** Mock-up `import`: the watch history is read (Stage, run rig). */
export default function Page() {
  const router = useRouter();
  const reach = useOnboarding((s) => s.reach);
  const next = useCallback(() => {
    reach("strava");
    router.replace("/onboarding/strava");
  }, [reach, router]);
  return (
    <OnboardingRoute>
      <HistoryImport onContinue={next} />
    </OnboardingRoute>
  );
}
