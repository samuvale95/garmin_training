"use client";

import { useParams } from "next/navigation";
import { useRequirePlan } from "@/lib/guards";
import { findPlanSession } from "@/lib/queries";
import { SessionStravaCmpScreen } from "@/components/v2/forma/containers";

/** Orologio e Strava (mock-up `strava_cmp`) for a plan session. */
export default function SessionStravaPage() {
  const params = useParams<{ id: string }>();
  const { plan, isHydrated } = useRequirePlan();
  const session = findPlanSession(plan, params.id);
  return <SessionStravaCmpScreen session={session} sessionPending={!isHydrated} back={`/session/${session?.id ?? params.id}`} />;
}
