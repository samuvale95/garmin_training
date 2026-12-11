"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { WatchConnect } from "@/components/v2/onboarding/WatchConnect";
import { safeReturnHref } from "@/lib/navigation";
import { useScreenReady } from "@/lib/useScreenReady";

/** Connect (or reconnect) the watch outside the first run: from the profile, the error
 * state, or the rate-limit screen. Same screens as onboarding step 3, without the step
 * counter; back and success go to `?from=` (default Oggi). */
function ConnectGarminContent() {
  useScreenReady(true);
  const router = useRouter();
  const from = useSearchParams().get("from");
  const returnHref = safeReturnHref(from, "/today");
  return <WatchConnect track="connect-garmin" back={returnHref} onConnected={() => router.push(returnHref)} />;
}

export default function ConnectGarminPage() {
  return (
    <Suspense fallback={null}>
      <ConnectGarminContent />
    </Suspense>
  );
}
