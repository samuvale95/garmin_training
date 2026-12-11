"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { StravaConnect } from "@/components/v2/onboarding/StravaConnect";
import { safeReturnHref } from "@/lib/navigation";
import { useScreenReady } from "@/lib/useScreenReady";

/** Strava outside the first run (mock-up `strava` without the step counter). Back, "Non
 * ora" and the end of the consent flow all return to `?from=` (default Impostazioni). */
function ConnectStravaContent() {
  useScreenReady(true);
  const router = useRouter();
  const returnHref = safeReturnHref(useSearchParams().get("from"), "/settings");
  return <StravaConnect track="connect-strava" back={returnHref} returnTo={returnHref} laterLabel="Non ora" onLater={() => router.push(returnHref)} />;
}

export default function ConnectStravaPage() {
  return (
    <Suspense fallback={null}>
      <ConnectStravaContent />
    </Suspense>
  );
}
