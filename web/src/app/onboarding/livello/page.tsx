"use client";

import { AvailabilityStep } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

export default function Page() {
  return (
    <OnboardingRoute>
      <AvailabilityStep />
    </OnboardingRoute>
  );
}
