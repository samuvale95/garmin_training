"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { PlanGeneration, useOnboarding } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

/** Mock-up `generazione`: the first plan is written (Stage, walk rig). */
export default function Page() {
  const router = useRouter();
  const reach = useOnboarding((s) => s.reach);
  const ready = useCallback(() => {
    reach("pronto");
    router.replace("/onboarding/pronto");
  }, [reach, router]);
  return (
    <OnboardingRoute>
      <PlanGeneration onReady={ready} />
    </OnboardingRoute>
  );
}
