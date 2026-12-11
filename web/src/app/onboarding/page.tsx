"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useOnboarding } from "@/components/v2/onboarding";
import { OnboardingRoute } from "@/components/v2/onboarding/OnboardingRoute";
import { AppStartStage } from "@/components/v2/global-states";

/** /onboarding resumes the first run where it was left (the step is kept on the phone).
 * The history loader is not resumed into: it goes on to Strava (the sync keeps running). */
function Resume() {
  const router = useRouter();
  const reached = useOnboarding((s) => s.reached);
  useEffect(() => {
    const step = reached === "import" ? "strava" : reached;
    router.replace(`/onboarding/${step}`);
  }, [reached, router]);
  return <AppStartStage />;
}

export default function Page() {
  return (
    <OnboardingRoute>
      <Resume />
    </OnboardingRoute>
  );
}
