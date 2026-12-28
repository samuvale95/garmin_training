"use client";

import { ChoiceStep } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

/** /onboarding: how to add the training. Coming back after a reload, the guided
 * questions and any draft already prepared are offered again from here. */
export default function Page() {
  return (
    <OnboardingRoute>
      <ChoiceStep />
    </OnboardingRoute>
  );
}
