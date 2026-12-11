"use client";

import { FormaScreen } from "@/components/v2/forma/containers";

/** v1 "Recupero" view, rebuilt in v2 as the Forma tab (D7: /body → /forma). Kept as an
 * export so any remaining v1 import renders the v2 screen; readiness, HRV, sleep and
 * load now live in Forma, its details sheet and /forma/prontezza. */
export function BodyView() {
  return <FormaScreen />;
}
