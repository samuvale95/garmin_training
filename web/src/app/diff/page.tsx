"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PlanGate } from "@/components/v2/piano/PlanGate";
import { DiffView, type DiffRow } from "@/components/v2/piano/WatchScreens";
import { weekdayShort } from "@/components/v2/piano/sessionInfo";
import { describeError } from "@/lib/errorText";
import { useGarminStatus, usePlanDiff, usePlanQuery, useStartSync } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

function short(x: { date: string; title: string }) {
  const d = new Date(`${x.date}T12:00:00`);
  return `${weekdayShort(x.date).charAt(0)}${weekdayShort(x.date).slice(1).toLowerCase()} ${d.getDate()}, ${x.title}`;
}

function listSub(xs: { date: string; title: string }[]) {
  if (xs.length === 0) return undefined;
  const head = xs.slice(0, 2).map(short).join("; ");
  return xs.length > 2 ? `${head} e altre ${xs.length - 2}` : head;
}

/** The saved plan against the watch calendar. The server decides what to write: this
 * screen only shows it and asks it to start. */
function PlanDiff() {
  const router = useRouter();
  const { data: plan, isHydrated } = usePlanQuery();
  // With no plan there can still be sessions of a deleted one to take off the watch.
  const connected = useGarminStatus().data?.connected;
  const diffQuery = usePlanDiff(connected === false ? null : plan?.sessions ?? (isHydrated ? [] : null));
  const startSync = useStartSync();
  const diff = diffQuery.data;
  // No watch, nothing to compare with: connect one instead of an error to retry.
  const disconnected = connected === false;
  useScreenReady(!!diff || diffQuery.isError);
  useEffect(() => {
    if (disconnected) router.replace("/connect-garmin");
  }, [disconnected, router]);
  const toRemove = diff?.to_remove ?? [];
  const total = diff ? diff.to_create.length + diff.changed.length + toRemove.length : 0;

  const rows: DiffRow[] | null = diff
    ? [
        { kind: "add", count: diff.to_create.length, sub: listSub(diff.to_create) },
        ...(diff.changed.length ? [{ kind: "change" as const, count: diff.changed.length, sub: listSub(diff.changed.map((c) => c.session)) }] : []),
        ...(toRemove.length ? [{ kind: "delete" as const, count: toRemove.length, sub: listSub(toRemove) }] : []),
      ]
    : null;

  return (
    <DiffView
      intro={diff && total === 0 ? "Il calendario dell'orologio è già uguale a Passo." : "Ecco cosa cambio sul calendario del tuo orologio. Tocco solo le sedute mandate da Passo."}
      rows={rows}
      notes={[]}
      error={
        diffQuery.isError
          ? describeError(diffQuery.error, "Non riesco a confrontare il piano con l'orologio.")
          : startSync.isError
            ? describeError(startSync.error, "Non sono riuscito ad avviare la scrittura. Riprova.")
            : null
      }
      onRetry={diffQuery.isError ? () => diffQuery.refetch() : undefined}
      busy={startSync.isPending}
      canWrite={total > 0}
      back="/week"
      onWrite={async () => {
        const started = await startSync.mutateAsync().catch(() => null);
        if (started) router.push(`/watch-sync?job=${started.job_id}`);
      }}
    />
  );
}

/** Old links to a draft's changes land on its preview, where activation now happens. */
function DiffContent() {
  const router = useRouter();
  const draft = useSearchParams().get("draft");
  useEffect(() => {
    if (draft) router.replace(`/week/programs/drafts/${draft}`);
  }, [draft, router]);
  return draft ? null : <PlanDiff />;
}

/** `invio_diff`. */
export default function DiffPage() {
  return (
    <PlanGate>
      <Suspense fallback={null}>
        <DiffContent />
      </Suspense>
    </PlanGate>
  );
}
