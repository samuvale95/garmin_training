"use client";

import { GoalStep } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

export default function Page() {
  return (
    <OnboardingRoute>
      <GoalStep />
    </OnboardingRoute>
  );
}
