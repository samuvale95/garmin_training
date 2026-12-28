"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useOnboarding } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";

/** The prepared plan is reviewed and activated in the same preview as every draft. */
function ToDraft() {
  const router = useRouter();
  const draftId = useOnboarding((s) => s.draftId);
  useEffect(() => {
    router.replace(draftId ? `/week/programs/drafts/${draftId}?from=onboarding` : "/onboarding");
  }, [draftId, router]);
  return null;
}

export default function Page() {
  return (
    <OnboardingRoute>
      <ToDraft />
    </OnboardingRoute>
  );
}
