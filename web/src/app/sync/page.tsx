"use client";
import { CheckIcon, AlertTriangleIcon, ClockIcon } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import { Suspense, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BrandMark } from "@/components/motion/BrandMark";
import { Illustration } from "@/components/Illustration";
import { PageHeader } from "@/components/PageHeader";
import { StatusDot, WordIn, BarGrow } from "@/components/motion/primitives";
import { useCancelSync, useSyncJobStatus } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useSyncFlowStore } from "@/lib/syncFlowStore";
import { useScreenReady } from "@/lib/useScreenReady";

function SyncScreenInner() {
  const router = useRouter();
  const jobId = useSearchParams().get("job");
  const { data: status } = useSyncJobStatus(jobId);
  useScreenReady(!jobId || !!status);
  const cancelSync = useCancelSync();
  const addJobHistory = usePassoStore((s) => s.addJobHistory);
  const startedAt = useSyncFlowStore((s) => s.startedAt);
  const navigatedRef = useRef(false);

  useEffect(() => {
    if (!status || navigatedRef.current) return;
    if (status.status === "running") return;

    navigatedRef.current = true;
    addJobHistory({
      jobId: status.job_id,
      finishedAt: new Date().toISOString(),
      total: status.total,
      succeeded: status.items.filter((i) => i.status === "ok").length,
      failed: status.items.filter((i) => i.status === "failed").length,
      items: status.items,
      durationMs: startedAt != null ? Date.now() - startedAt : null,
    });
    router.push(`/sync/result?job=${status.job_id}`);
  }, [status, addJobHistory, startedAt, router]);

  if (!jobId) {
    return (
      <div style={{ minHeight: "100dvh", background: "var(--inchiostro)", color: "var(--crema)" }}>
        <div className="detail stack" style={{ paddingTop: 22 }}>
          <PageHeader color="var(--crema)" />
          <p>Nessuna scrittura in corso.</p>
        </div>
      </div>
    );
  }

  const total = status?.total ?? 0;
  const completed = status?.completed ?? 0;
  const done = status?.items.filter((i) => i.status === "ok").length ?? 0;
  const failed = status?.items.filter((i) => i.status === "failed").length ?? 0;
  const queued = total - completed;
  const progress = total > 0 ? completed / total : 0;
  const lastThree = status?.items.slice(Math.max(0, completed - 3), completed + 1).slice(-3) ?? [];

  return (
    <div style={{ minHeight: "100dvh", background: "var(--inchiostro)", color: "var(--crema)" }}>
      <div className="detail stack" style={{ minHeight: "100dvh", paddingTop: 24, paddingBottom: 24 }}>
        <div className="detail-head">
          <div className="detail-head-start" style={{ gap: 10 }}>
            <PageHeader color="var(--crema)" />
            <BrandMark height={26} color="var(--crema)" />
          </div>
          <span className="detail-caption" style={{ color: "var(--inchiostro-su-scuro)" }}>scrivo su Garmin</span>
        </div>

        <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 8 }}>
          <WordIn style={{ font: "600 72px/1 var(--font-sans)", letterSpacing: "-.05em" }}>{completed}</WordIn>
          <span style={{ fontSize: 16, color: "var(--inchiostro-su-scuro)" }}>di {total} sessioni</span>
        </div>

        <BarGrow value={progress} height={8} trackColor="rgba(246,238,218,.14)" />

        <div className="stats" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
          <Count icon={<CheckIcon aria-hidden="true" />} value={done} label="fatte" color="var(--verde-tratto)" />
          <Count icon={<AlertTriangleIcon aria-hidden="true" />} value={failed} label="rifiutata" color="var(--corallo-chiaro)" />
          <Count icon={<ClockIcon aria-hidden="true" />} value={queued} label="in coda" color="var(--inchiostro-su-scuro)" />
        </div>

        <div className="card" style={{ flex: 1, position: "relative", minHeight: 150, background: "rgba(246,238,218,.08)", color: "var(--crema)", overflow: "hidden" }}>
          <div style={{ maxWidth: 180, position: "relative", zIndex: 2 }}>
            <p className="card-title" style={{ color: "var(--crema)" }}>Puoi chiudere</p>
            <p className="font-serif-italic" style={{ fontSize: 14.5, color: "var(--inchiostro-su-scuro)", margin: "4px 0 0", lineHeight: 1.35 }}>
              Continuo io. Ti trovo il riepilogo quando torni.
            </p>
          </div>
          <Illustration name="attesa" width={120} height={130} right={10} bottom={0} />
        </div>

        <div className="stack" style={{ gap: 10 }}>
          {lastThree.map((item, i) => {
            const statusLabel = item.status === "ok" ? "ok" : item.status === "failed" ? item.error ?? "errore" : "invio";
            return (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <StatusDot kind={item.status === "ok" ? "success" : item.status === "failed" ? "error" : "in_progress"} />
                <span style={{ fontSize: 13, flex: 1 }}>{item.title}</span>
                <span className="font-mono" style={{ fontSize: 12, color: item.status === "failed" ? "var(--corallo-chiaro)" : "var(--inchiostro-su-scuro)" }}>{statusLabel}</span>
              </div>
            );
          })}
        </div>

        <button data-track="sync.jobid"
          type="button"
          onClick={() => jobId && cancelSync.mutate(jobId)}
          {...dis(cancelSync.isPending || status?.cancel_requested, "annullamento_richiesto")}
          className="btn"
          data-size="sm"
          data-block
          style={{ background: "rgba(246,238,218,.12)", borderColor: "rgba(246,238,218,.24)", color: "var(--crema)" }}
        >
          {status?.cancel_requested ? "Mi fermo dopo questa sessione…" : "Interrompi dopo questa"}
        </button>
      </div>
    </div>
  );
}

function Count({ value, label, color, icon }: { value: number; label: string; color: string; icon: React.ReactNode }) {
  return (
    <div>
      <p style={{ font: "600 20px/1 var(--font-sans)", color, margin: "0 0 2px" }}>{value}</p>
      <p style={{ fontSize: 12, color: "var(--inchiostro-su-scuro)", margin: 0 }}>{icon} {label}</p>
    </div>
  );
}

export default function SyncPage() {
  return (
    <Suspense fallback={null}>
      <SyncScreenInner />
    </Suspense>
  );
}
