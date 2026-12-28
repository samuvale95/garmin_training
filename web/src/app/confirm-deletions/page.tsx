"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useScreenReady } from "@/lib/useScreenReady";

/** Old address: deletions are no longer chosen one by one. The server replaces or
 * removes only the workouts Passo created, and a draft's removals are confirmed in its
 * preview. */
function Redirect() {
  const router = useRouter();
  const draft = useSearchParams().get("draft");
  useEffect(() => {
    router.replace(draft ? `/week/programs/drafts/${draft}` : "/diff");
  }, [draft, router]);
  return null;
}

export default function ConfirmDeletionsPage() {
  useScreenReady(true);
  return (
    <Suspense fallback={null}>
      <Redirect />
    </Suspense>
  );
}
