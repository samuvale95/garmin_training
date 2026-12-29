"use client";

import { Suspense, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Stage } from "@/components/v2";
import { AppErrorState } from "@/components/v2/global-states";
import { dis } from "@/lib/disabled";
import { useCancelSync, useInvalidateCalendarData, useSyncJobStatus } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useSyncFlowStore } from "@/lib/syncFlowStore";
import { useScreenReady } from "@/lib/useScreenReady";
import s from "@/components/v2/global-states/states.module.css";

/** Writing sessions to the watch (mock-up `invio_progress` look): the Stage with the walk
 * rig, real progress from the sync job (`completed / total`), the session being written
 * as the step label and its count top-right. Closing is safe: the job runs on the server.
 * When it ends, the summary is stored and /sync/result opens. */
function SyncScreenInner() {
  const router = useRouter();
  const jobId = useSearchParams().get("job");
  const { data: status, isError, refetch } = useSyncJobStatus(jobId);
  useScreenReady(!jobId || !!status || isError);
  const cancelSync = useCancelSync();
  const addJobHistory = usePassoStore((st) => st.addJobHistory);
  const startedAt = useSyncFlowStore((st) => st.startedAt);
  const recordedRef = useRef(false);
  const invalidateCalendarData = useInvalidateCalendarData();
  const finished = !!status && status.status !== "running";

  useEffect(() => {
    if (!status || !finished || recordedRef.current) return;
    recordedRef.current = true;
    addJobHistory({
      jobId: status.job_id,
      finishedAt: new Date().toISOString(),
      total: status.total,
      succeeded: status.items.filter((i) => i.status === "ok").length,
      failed: status.items.filter((i) => i.status === "failed").length,
      items: status.items,
      durationMs: startedAt != null ? Date.now() - startedAt : null,
    });
    // What the watch holds has changed: the calendar and the differences are read again.
    invalidateCalendarData();
  }, [status, finished, addJobHistory, startedAt, invalidateCalendarData]);

  // On its own, so that a new status object does not cancel the way to the summary.
  const finishedJob = finished ? status.job_id : null;
  useEffect(() => {
    if (!finishedJob) return;
    const t = window.setTimeout(() => router.push(`/sync/result?job=${finishedJob}`), 1_400);
    return () => window.clearTimeout(t);
  }, [finishedJob, router]);

  if (!jobId || isError) {
    return (
      <div style={{ minHeight: "calc(100dvh - var(--topnav-h, 0px))", display: "flex", flexDirection: "column" }}>
        <AppErrorState
          title={jobId ? "Non trovo l'invio" : "Nessun invio in corso"}
          body={jobId ? "Le sedute già scritte restano sull'orologio. Riprova a leggere lo stato." : "Non sto scrivendo niente sull'orologio in questo momento."}
          onRetry={() => (jobId ? void refetch() : router.push("/week"))}
        />
      </div>
    );
  }

  const total = status?.total ?? 0;
  const completed = status?.completed ?? 0;
  const items = status?.items ?? [];
  // One step per session: the counter reads "7/12" and the label names the session.
  const steps = items.length ? items.map((i) => i.title) : ["Confronto con il calendario"];
  const step = Math.min(completed, Math.max(steps.length - 1, 0));

  return (
    <Stage
      kicker="Scrivo sull'orologio"
      steps={steps}
      step={step}
      progress={total > 0 ? completed / total : null}
      rig="walk"
      done={finished}
      title={["Scrivo", "sul tuo", "orologio"]}
      tag="Puoi chiudere: continuo io."
      action={
        !finished ? (
          <button
            type="button"
            className={s.stageLink}
            data-track="sync.cancel"
            {...dis(cancelSync.isPending || !!status?.cancel_requested, "annullamento_richiesto")}
            onClick={() => {
              if (!cancelSync.isPending && !status?.cancel_requested) cancelSync.mutate(jobId);
            }}
          >
            {status?.cancel_requested ? "Mi fermo dopo questa…" : "Interrompi"}
          </button>
        ) : undefined
      }
    />
  );
}

export default function SyncPage() {
  return (
    <Suspense fallback={null}>
      <SyncScreenInner />
    </Suspense>
  );
}
