"use client";

import { useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import { PlanGeneration, useOnboarding } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

/** The first plan is written (Stage, walk rig), then reviewed as a draft. */
function Generation() {
  const router = useRouter();
  const reach = useOnboarding((s) => s.reach);
  // A credit is only spent after the confirmation on the previous step.
  const allowed = useOnboarding((s) => s.creditOk || !!s.draftId);
  useEffect(() => {
    if (!allowed) router.replace("/onboarding/livello");
  }, [allowed, router]);
  const ready = useCallback(() => {
    reach("pronto");
    const { draftId } = useOnboarding.getState();
    router.replace(draftId ? `/week/programs/drafts/${draftId}?from=onboarding` : "/onboarding");
  }, [reach, router]);
  return allowed ? <PlanGeneration onReady={ready} /> : null;
}

export default function Page() {
  return (
    <OnboardingRoute>
      <Generation />
    </OnboardingRoute>
  );
}
