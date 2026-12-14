"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AppStartStage } from "@/components/v2/global-states";
import { useOnboarding } from "@/components/v2/onboarding/onboardingStore";
import { useMounted } from "@/lib/hydration";
import { useAthleteProfile, usePlanQuery } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

/** `/` (the PWA start URL): mock-up `avvio` while the first answers arrive, then the
 * first-run routing.
 *
 * - a plan → Oggi;
 * - no plan and no athlete profile → the first run (resumed where it was left);
 * - no plan but a profile → the first run if it was left half-way, otherwise Oggi (its
 *   empty state offers to create the plan).
 *
 * A failed answer never traps anyone in onboarding: the fallback is Oggi. */
export default function EntryPage() {
  const router = useRouter();
  const mounted = useMounted();
  const { data: plan, isHydrated } = usePlanQuery();
  const athlete = useAthleteProfile();
  const onboarding = useOnboarding();
  const decided = mounted && (!!plan || (isHydrated && !athlete.isPending));
  useScreenReady(true);

  useEffect(() => {
    if (!decided) return;
    if (plan) return router.replace("/today");
    if (athlete.isError) return router.replace("/today");
    const noProfile = athlete.data?.athlete == null;
    const halfWay = onboarding.reached !== "su-di-te" && !onboarding.finished;
    router.replace(noProfile || halfWay ? "/onboarding" : "/today");
  }, [decided, plan, athlete.isError, athlete.data, onboarding.reached, onboarding.finished, router]);

  return <AppStartStage />;
}
