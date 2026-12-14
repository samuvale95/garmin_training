"use client";

import { RunningStep } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

export default function Page() {
  return (
    <OnboardingRoute>
      <RunningStep />
    </OnboardingRoute>
  );
}
