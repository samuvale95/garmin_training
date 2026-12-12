"use client";

import { Card, EmptyState, ScreenHeader, Skeleton } from "@/components/v2";
import { useIsAdmin } from "@/lib/agents";
import { useScreenReady } from "@/lib/useScreenReady";
import { Admins } from "./Admins";
import { Control } from "./Control";
import { GarminProbe } from "./GarminProbe";
import { Proposals } from "./Proposals";
import { Runs } from "./Runs";
import s from "./agents.module.css";

/** Screen "Agenti" (admin only): the switch, the budget, the proposal queue and the run
 * history. Agents only ever propose; every change goes through a decision here. */
export function AgentsScreen() {
  const { data: me, isPending } = useIsAdmin();
  useScreenReady(!isPending);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Agenti" back="/settings" />
      {isPending ? (
        <Card>
          <Skeleton height={120} radius={14} />
        </Card>
      ) : !me?.is_admin ? (
        <EmptyState art="vuoto" title="Solo per chi amministra" body="Questa pagina è riservata a chi amministra l’app." />
      ) : (
        <>
          <Control />
          <Proposals />
          <Runs />
          <Admins />
          <GarminProbe />
        </>
      )}
    </div>
  );
}
