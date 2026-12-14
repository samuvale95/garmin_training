"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CoachScreen } from "@/components/v2/forma/containers";

/** v1 links reached `/coach?activity=<id>` (redirected here by next.config): that was a
 * single run's analysis, which now lives at /forma/corsa/<id>. */
function ActivityRedirect() {
  const params = useSearchParams();
  const router = useRouter();
  const activity = Number(params.get("activity"));
  useEffect(() => {
    if (activity > 0) router.replace(`/forma/corsa/${activity}`);
  }, [activity, router]);
  return null;
}

/** Il tuo coach (mock-up `coach`). */
export default function CoachPage() {
  return (
    <>
      <Suspense fallback={null}>
        <ActivityRedirect />
      </Suspense>
      <CoachScreen />
    </>
  );
}
