"use client";

import { Suspense, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PushOkView, PushStage } from "@/components/v2/piano/WatchScreens";
import { weekdayName } from "@/components/v2/piano/sessionInfo";
import { useCancelSync, useGarminPushStatus, useGarminStatus, useInvalidateCalendarData, useRetryGarminPush, useSyncJobStatus } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { toDateKey } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";

function firstDayLabel(dates: string[]): string | null {
  const today = toDateKey(new Date());
  const next = dates.filter((d) => d >= today).sort()[0];
  if (!next) return null;
  return next === today ? "oggi" : weekdayName(next);
}

/** A write job started from /diff: real count from `/plan/sync/{job}`. */
function JobProgress({ jobId }: { jobId: string }) {
  const router = useRouter();
  const { data: status, isError } = useSyncJobStatus(jobId);
  const cancel = useCancelSync();
  const addJobHistory = usePassoStore((s) => s.addJobHistory);
  const invalidate = useInvalidateCalendarData();
  const recorded = useRef(false);
  useScreenReady(!!status || isError);

  const finished = !!status && status.status !== "running";
  useEffect(() => {
    if (!status || !finished || recorded.current) return;
    recorded.current = true;
    invalidate();
    addJobHistory({
      jobId: status.job_id,
      finishedAt: new Date().toISOString(),
      total: status.total,
      succeeded: status.items.filter((i) => i.status === "ok").length,
      failed: status.items.filter((i) => i.status === "failed").length,
      items: status.items,
      durationMs: null,
    });
    if (status.failure_category === "rate_limited" || status.failure_category === "auth_failed") router.replace("/rate-limit");
  }, [status, finished, addJobHistory, invalidate, router]);

  if (finished && status) {
    const ok = status.items.filter((i) => i.status === "ok");
    return <PushOkView written={ok.length} failed={status.items.filter((i) => i.status === "failed").length} firstDay={firstDayLabel(ok.map((i) => i.date))} onRetry={() => router.replace("/diff")} />;
  }

  const items = status?.items ?? [];
  const adds = items.filter((i) => i.kind === "create").length;
  const changes = items.filter((i) => i.kind === "replace").length;
  const steps = [adds ? `Aggiungo ${adds} ${adds === 1 ? "seduta" : "sedute"}` : null, changes ? `Cambio ${changes} ${changes === 1 ? "seduta" : "sedute"}` : null].filter((x): x is string => !!x);
  const current = items[status?.completed ?? 0];
  const step = current && current.kind === "replace" && adds ? 1 : 0;
  return (
    <PushStage
      steps={steps.length ? steps : ["Confronto con il calendario"]}
      step={step}
      progress={status && status.total > 0 ? status.completed / status.total : null}
      onStop={() => !cancel.isPending && cancel.mutate(jobId)}
      stopping={cancel.isPending || status?.cancel_requested}
      onClose={() => router.push("/week")}
    />
  );
}

/** The automatic push after a plan change (`/garmin/push/status`). */
function AutoPush() {
  const router = useRouter();
  const push = useGarminPushStatus();
  const garmin = useGarminStatus();
  const retry = useRetryGarminPush();
  useScreenReady(!!push.data || push.isError);
  const data = push.data;
  const writing = data?.sessions.filter((x) => !x.removing) ?? [];
  const removing = data?.sessions.filter((x) => x.removing) ?? [];
  const pending = data ? data.counts.pending : 0;
  const done = !!data && !data.running && pending === 0;

  useEffect(() => {
    if (!done && garmin.data?.cooldown_active) router.replace("/rate-limit");
  }, [done, garmin.data?.cooldown_active, router]);

  if (done || push.isError) {
    const ok = writing.filter((x) => x.status === "ok");
    return (
      <PushOkView
        written={ok.length}
        failed={data?.counts.failed ?? 0}
        firstDay={firstDayLabel(ok.map((x) => x.date))}
        onRetry={() => retry.mutate()}
      />
    );
  }

  const total = data?.sessions.length ?? 0;
  const steps = [`Scrivo ${writing.length} ${writing.length === 1 ? "seduta" : "sedute"}`, ...(removing.length ? [`Tolgo ${removing.length} ${removing.length === 1 ? "vecchia seduta" : "vecchie sedute"}`] : [])];
  const writingLeft = writing.some((x) => x.status === "pending");
  return (
    <PushStage
      steps={data ? steps : ["Confronto con il calendario"]}
      step={writingLeft ? 0 : Math.min(1, steps.length - 1)}
      progress={data && total > 0 ? (data.counts.ok + data.counts.failed) / total : null}
      onClose={() => router.push("/week")}
    />
  );
}

function Content() {
  const job = useSearchParams().get("job");
  return job ? <JobProgress jobId={job} /> : <AutoPush />;
}

/** `invio_progress` → `invio_ok`: writing the plan to the watch calendar. */
export default function WatchSyncPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
