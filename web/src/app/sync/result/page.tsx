"use client";
import { CheckIcon, SyncIcon } from "@/components/Icons";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Illustration } from "@/components/Illustration";
import { PageHeader } from "@/components/PageHeader";
import { PrimaryButton, WordIn } from "@/components/motion/primitives";
import { useMountOnce } from "@/lib/motion";
import { useStartSync, useSyncJobStatus } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useSyncFlowStore } from "@/lib/syncFlowStore";
import { capitalize, formatDuration, formatShortDate, numberToItalianWords } from "@/lib/format";
import { useScreenReady } from "@/lib/useScreenReady";

function ResultScreenInner() {
  const router = useRouter();
  const jobId = useSearchParams().get("job");
  const animate = useMountOnce("sync-result");
  const { data: liveStatus } = useSyncJobStatus(jobId);
  const history = usePassoStore((s) => s.writeJobHistory);
  const flow = useSyncFlowStore();
  const startSync = useStartSync();

  const status = liveStatus ?? history.find((h) => h.jobId === jobId);
  useScreenReady(!!status);
  if (!status) {
    return (
      <div className="detail stack">
        <div className="detail-head"><div className="detail-head-start"><PageHeader /></div></div>
        <div className="notice" data-tone="info"><p>Nessun risultato da mostrare.</p></div>
      </div>
    );
  }

  const items = status.items;
  const total = status.total;
  const succeeded = items.filter((i) => i.status === "ok").length;
  const failed = items.filter((i) => i.status === "failed");
  const created = items.filter((i) => i.kind === "create" && i.status === "ok").length;
  const replaced = items.filter((i) => i.kind === "replace" && i.status === "ok").length;
  const durationMs = "durationMs" in status ? status.durationMs : null;

  async function retryFailed() {
    const failedKeys = new Set(failed.map((f) => `${f.date}|${f.title}`));
    const toCreate = flow.toCreate.filter((s) => failedKeys.has(`${s.date}|${s.title}`));
    const changed = flow.changed.filter((c) => failedKeys.has(`${c.session.date}|${c.session.title}`));
    flow.markStarted();
    const { job_id } = await startSync.mutateAsync({
      to_create: toCreate,
      changed: changed.map((c) => ({
        session: c.session,
        scheduled_workout_id: c.workout.scheduled_workout_id,
        workout_id: c.workout.workout_id,
        workout_date: c.workout.date,
        workout_sport: c.workout.sport,
        workout_title: c.workout.title,
      })),
    });
    router.push(`/sync?job=${job_id}`);
  }

  return (
    <div className="detail stack">
      <div className="detail-head"><div className="detail-head-start"><PageHeader /></div></div>
      <div
        className="card"
        style={{
          background: "var(--verde)",
          color: "var(--verde-testo)",
          borderRadius: "var(--radius-card-lg)",
          padding: 20,
          minHeight: 190,
          position: "relative",
          overflow: "hidden",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ flex: 1, minWidth: 0, position: "relative", zIndex: 2 }}>
          <p style={{ fontSize: 12, fontWeight: 600, margin: 0 }}><CheckIcon className="action-symbol" aria-hidden="true" />scritte sul calendario</p>
          <WordIn active={animate} delayMs={300} style={{ font: "600 52px/1 var(--font-sans)", letterSpacing: "-.045em", marginTop: 8 }}>
            {succeeded}
            <span style={{ fontSize: 24, color: "var(--verde-testo)" }}>/{total}</span>
          </WordIn>
          <p className="font-serif-italic" style={{ fontSize: 15, margin: "8px 0 0" }}>
            {failed.length === 0 ? "Il blocco è pronto." : "Quasi tutto pronto."}
          </p>
        </div>
        <div style={{ width: 110, height: 120, position: "relative", flexShrink: 0 }}>
          <Illustration name="esultanza" width={110} height={120} position="relative" active={animate} delayMs={700} />
        </div>
      </div>

      {failed.length > 0 && (
        <section className="section" style={{ marginTop: 0 }}>
          <div className="section-head">
            <h2 className="section-title">
              {failed.length === 1 ? "Una è rimasta indietro" : `${capitalize(numberToItalianWords(failed.length))} sono rimaste indietro`}
            </h2>
          </div>
          <ul className="list">
            {failed.map((item, i) => (
              <li key={i} className="row" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
                  <span className="row-title">{item.title}</span>
                  <span className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)" }}>{formatShortDate(item.date)}</span>
                </div>
                <span className="row-meta" style={{ color: "var(--danger)", marginTop: 0 }}>{item.error ?? "Motivo non specificato."}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="stats" style={{ gridTemplateColumns: durationMs != null ? "repeat(3, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))" }}>
        {durationMs != null && <Metric label="durata" value={formatDuration(durationMs)} />}
        <Metric label="cancellate" value={replaced} />
        <Metric label="create" value={created} />
      </div>

      <div className="stack" style={{ marginTop: 8 }}>
        {failed.length > 0 && (
          <PrimaryButton data-track="sync.result.retryfailed" state={startSync.isPending ? "loading" : "idle"} onClick={retryFailed}>
            <SyncIcon className="action-symbol" aria-hidden="true" />Riprova solo queste {numberToItalianWords(failed.length)}
          </PrimaryButton>
        )}
        <button data-track="sync.result.router-push"
          type="button"
          onClick={() => router.push("/week")}
          className="btn"
          data-variant="quiet"
          data-block
        >
          Guarda la settimana
        </button>
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="card stat" style={{ padding: "12px 14px" }}>
      <span className="stat-value font-mono" style={{ fontSize: 18 }}>{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

export default function SyncResultPage() {
  return (
    <Suspense fallback={null}>
      <ResultScreenInner />
    </Suspense>
  );
}
