"use client";

import { Suspense, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PushFailedView, PushOkView, PushStage } from "@/components/v2/piano/WatchScreens";
import { describeError, describeSyncFailure } from "@/lib/errorText";
import { weekdayName } from "@/components/v2/piano/sessionInfo";
import { useCancelSync, useGarminPushStatus, useGarminStatus, useInvalidateCalendarData, useRetryGarminPush, useSyncJobStatus } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { currentDayKey, useTodayKey } from "@/lib/today";
import { useScreenReady } from "@/lib/useScreenReady";

function firstDayLabel(dates: string[]): string | null {
  const today = currentDayKey();
  const next = dates.filter((d) => d >= today).sort()[0];
  if (!next) return null;
  return next === today ? "oggi" : weekdayName(next);
}

/** A write job started from /diff: real count from `/plan/sync/{job}`. */
function JobProgress({ jobId }: { jobId: string }) {
  useTodayKey(); // «oggi» in the summary follows midnight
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

  // A job that stopped before writing is not «tutto sull'orologio».
  if (finished && status?.status === "failed") {
    return <PushFailedView advice={describeSyncFailure(status.failure_category, status.failure)} onRetry={() => router.replace("/diff")} />;
  }
  if (isError && !status) {
    return <PushFailedView advice={{ message: "Non riesco a seguire questo invio. Il piano è salvato in Passo.", action: null }} onRetry={() => router.replace("/diff")} />;
  }

  if (finished && status) {
    const ok = status.items.filter((i) => i.status === "ok");
    return <PushOkView written={ok.length} failed={status.items.filter((i) => i.status === "failed").length} firstDay={firstDayLabel(ok.map((i) => i.date))} onRetry={() => router.replace("/diff")} />;
  }

  const items = status?.items ?? [];
  const adds = items.filter((i) => i.kind === "create").length;
  const changes = items.filter((i) => i.kind === "replace").length;
  const removals = items.filter((i) => i.kind === "remove").length;
  const phases = [
    { kind: "create", label: adds ? `Aggiungo ${adds} ${adds === 1 ? "seduta" : "sedute"}` : null },
    { kind: "replace", label: changes ? `Cambio ${changes} ${changes === 1 ? "seduta" : "sedute"}` : null },
    { kind: "remove", label: removals ? `Tolgo ${removals} ${removals === 1 ? "seduta" : "sedute"}` : null },
  ].filter((x): x is { kind: string; label: string } => !!x.label);
  const steps = phases.map((x) => x.label);
  const current = items[status?.completed ?? 0];
  const step = Math.max(0, phases.findIndex((x) => x.kind === current?.kind));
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
  useTodayKey();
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

  // No watch, nothing is being written: connect one instead of a progress that never moves.
  const disconnected = garmin.data?.connected === false;
  useEffect(() => {
    if (disconnected) router.replace("/connect-garmin");
  }, [disconnected, router]);
  if (disconnected) return null;

  const failure = retry.isError
    ? describeError(retry.error, "Non sono riuscito ad avviare l’invio. Riprova.")
    : push.isError
      ? describeError(push.error, "Non riesco a leggere lo stato dell’invio.")
      : data && !data.running && data.run_error
        ? describeSyncFailure(null, data.run_error)
        : null;
  if (failure) return <PushFailedView advice={failure} onRetry={() => (push.isError ? void push.refetch() : retry.mutate())} retrying={retry.isPending || push.isFetching} />;

  if (done) {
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
