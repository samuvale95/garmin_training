"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AppErrorState, AppStartStage } from "@/components/v2/global-states";
import { useOnboarding } from "@/components/v2/onboarding/onboardingStore";
import { useMounted } from "@/lib/hydration";
import { useProgramDrafts } from "@/lib/programDrafts";
import { useAthleteProfile, usePlanQuery } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

/** `/` (the PWA start URL): mock-up `avvio` while the first answers arrive, then the
 * first-run routing.
 *
 * - a plan → Oggi;
 * - no plan → the first run, when it was never finished or skipped and the account is new
 *   (no athlete profile), or it was left half-way (questions answered, a draft waiting);
 *   otherwise Oggi (its empty state offers to add training).
 *
 * A plan that cannot be read is not «no plan»: it offers to retry. */
export default function EntryPage() {
  const router = useRouter();
  const mounted = useMounted();
  const planQuery = usePlanQuery();
  const { data: plan, isHydrated } = planQuery;
  const athlete = useAthleteProfile();
  const drafts = useProgramDrafts();
  const onboarding = useOnboarding();
  const decided = mounted && (!!plan || (isHydrated && !athlete.isPending && !drafts.isPending));
  const failed = mounted && planQuery.isError && !isHydrated;
  useScreenReady(true);

  useEffect(() => {
    if (!decided) return;
    if (plan) return router.replace("/today");
    const newAccount = !athlete.isError && athlete.data?.athlete == null;
    const halfWay = onboarding.reached !== "su-di-te" || !!drafts.data?.drafts.some((d) => d.status !== "active");
    router.replace(!onboarding.finished && (newAccount || halfWay) ? "/onboarding" : "/today");
  }, [decided, plan, athlete.isError, athlete.data, drafts.data, onboarding.reached, onboarding.finished, router]);

  if (failed) return <AppErrorState error={planQuery.error} onRetry={() => void planQuery.refetch()} />;
  return <AppStartStage />;
}
