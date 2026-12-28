"use client";

import type { ReactNode } from "react";
import { AppErrorState } from "@/components/v2/global-states";
import { usePlanQuery } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

function PlanReadError({ route, error, onRetry }: { route?: string; error: unknown; onRetry: () => void }) {
  useScreenReady(true, route);
  return <AppErrorState error={error} onRetry={onRetry} />;
}

/** A plan that could not be read is not an empty plan: say so and offer to retry,
 * instead of waiting for ever or showing «no plan». With a copy already on this device
 * the screen shows it and this never appears. */
export function PlanGate({ route, children }: { route?: string; children: ReactNode }) {
  const plan = usePlanQuery();
  if (plan.isError && !plan.isHydrated) return <PlanReadError route={route} error={plan.error} onRetry={() => void plan.refetch()} />;
  return children;
}
