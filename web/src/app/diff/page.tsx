"use client";
import { SyncIcon as ActionSync } from "@/components/Icons";

import { WatchIcon as ScreenSymbol } from "@/components/Icons";

import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { PrimaryButton, Skeleton } from "@/components/motion/primitives";
import { useRequirePlan } from "@/lib/guards";
import { usePlanDiff, useStartSync } from "@/lib/queries";
import { useSyncFlowStore } from "@/lib/syncFlowStore";
import { capitalize, formatShortDate, numberToItalianWords, planStepsSummary } from "@/lib/format";
import type { TrainingSession } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

export default function DiffPage() {
  const router = useRouter();
  const { plan } = useRequirePlan();
  // Same query (and so the same cache entry) Oggi already ran to count the differences:
  // arriving here from its banner needs no new request at all.
  const diffQuery = usePlanDiff(plan?.sessions ?? null);
  const startSync = useStartSync();
  const setSelection = useSyncFlowStore((s) => s.setSelection);
  const markStarted = useSyncFlowStore((s) => s.markStarted);

  const diff = plan ? diffQuery.data : undefined;
  useScreenReady(!!diff || diffQuery.isError || !!plan && plan.sessions.length === 0);

  async function writeNewOnly() {
    if (!diff) return;
    setSelection(diff.to_create, []);
    const { job_id } = await startSync.mutateAsync({ to_create: diff.to_create, changed: [] });
    markStarted();
    router.push(`/sync?job=${job_id}`);
  }

  function reviewChanged() {
    if (!diff) return;
    setSelection([], diff.changed);
    router.push("/confirm-deletions");
  }

  return (
    <div className="detail stack" style={{ minHeight: "100dvh", paddingBottom: 120 }}>
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/week" />
          <span className="detail-caption">Confronto con Garmin Connect</span>
        </div>
      </div>

      <div>
        <h1 className="page-title" style={{ margin: "0 0 6px" }}>
          <ScreenSymbol className="heading-symbol" aria-hidden="true" />
          {diff && diff.to_create.length + diff.changed.length === 0 ? "Nessuna modifica da inviare" : diff ? `${capitalize(numberToItalianWords(diff.to_create.length + diff.changed.length))} ${diff.to_create.length + diff.changed.length === 1 ? "modifica da inviare" : "modifiche da inviare"}` : "Confronto Garmin Connect"}
        </h1>
        <p className="page-sub font-serif-italic" style={{ margin: 0 }}>
          Il piano attivo viene inviato automaticamente a Garmin Connect. Qui puoi confrontare e avviare un invio manuale; l’orologio si sincronizza separatamente.
        </p>
      </div>

      {diff && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span className="badge" data-tone="ok">{diff.to_create.length} nuove</span>
          <span className="badge" data-tone="warn">{diff.changed.length} cambiate</span>
          <span className="badge">{diff.already_present.length - diff.changed.length} uguali</span>
        </div>
      )}

      <div className="stack">
        {diffQuery.isError && (
          <div role="alert" className="notice" data-tone="danger">
            <p>Impossibile caricare il confronto con Garmin Connect.</p>
            <button className="btn" data-size="sm" data-track="diff.retry" onClick={() => diffQuery.refetch()}>
              <ActionSync className="action-symbol" aria-hidden="true" />Riprova
            </button>
          </div>
        )}
        {startSync.isError && (
          <div role="alert" className="notice" data-tone="danger">
            <p>Impossibile avviare l’invio a Garmin Connect. Riprova.</p>
          </div>
        )}
        {diff && diff.to_create.length + diff.changed.length === 0 && (
          <div role="status" className="notice" data-tone="info">
            <p>Non ci sono modifiche da inviare. Torna al piano per controllare lo stato dell’invio automatico.</p>
          </div>
        )}
        {!diff && !diffQuery.isError && !!plan?.sessions.length &&
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} height={64} radius={18} />)}

        {diff?.to_create.map((session, i) => (
          <SessionCard key={`new-${i}`} kind="new" session={session} />
        ))}
        {diff?.changed.map((change, i) => (
          <ChangedCard key={`changed-${i}`} session={change.session} previousTitle={change.workout.title} />
        ))}
        {diff?.already_present
          .filter((s) => !diff.changed.some((c) => c.session.date === s.date && c.session.title === s.title))
          .map((session, i) => (
            <SessionCard key={`same-${i}`} kind="same" session={session} />
          ))}
      </div>

      <div className="detail-sticky">
        <div className="stack" style={{ gap: 8 }}>
          {diff && diff.to_create.length + diff.changed.length === 0 ? (
            <button type="button" className="btn" data-variant="primary" data-block data-track="diff.return" onClick={() => router.push("/week/programs#programs-garmin")}>
              Torna al piano
            </button>
          ) : (
            <PrimaryButton data-track="diff.writenewonly"
              state={!diff || diff.to_create.length === 0 ? "disabled" : startSync.isPending ? "loading" : "idle"}
              onClick={writeNewOnly}
            >
              {diff ? (diff.to_create.length === 1 ? "Invia a Garmin la nuova seduta" : `Invia a Garmin le ${diff.to_create.length} nuove sedute`) : "Confronto in corso…"}
            </PrimaryButton>
          )}
          {diff && diff.changed.length > 0 && (
            <button data-track="diff.reviewchanged"
              type="button"
              onClick={reviewChanged}
              className="btn"
              data-variant="quiet"
              data-block
            >
              Controlla le {numberToItalianWords(diff.changed.length)} sedute modificate
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function SessionCard({ kind, session }: { kind: "new" | "same"; session: TrainingSession }) {
  const summary = planStepsSummary(session.steps ?? []);
  return (
    <div
      className="card"
      style={{
        background: kind === "same" ? "var(--surface-sunk)" : undefined,
        padding: 16,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
        <p className="card-title" style={{ fontSize: 14 }}>{session.title}</p>
        <span className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)" }}>{formatShortDate(session.date)}</span>
      </div>
      {summary && (
        <p className="font-mono card-meta" style={{ fontSize: 12, color: "var(--ink-2)", margin: "4px 0 0" }}>{summary}</p>
      )}
      <div style={{ marginTop: 8 }}>
        <span className="badge" data-tone={kind === "new" ? "ok" : undefined}>
          {kind === "new" ? "nuova · la creo" : "già su Garmin"}
        </span>
      </div>
    </div>
  );
}

function ChangedCard({ session, previousTitle }: { session: TrainingSession; previousTitle: string }) {
  const summary = planStepsSummary(session.steps ?? []);
  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 6 }}>
        <p className="card-title" style={{ fontSize: 14 }}>{session.title}</p>
        <span className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)" }}>{formatShortDate(session.date)}</span>
      </div>
      <p className="font-mono" style={{ fontSize: 13, color: "var(--danger)", textDecoration: "line-through", margin: "0 0 2px" }}>
        era {previousTitle}
      </p>
      <p className="font-mono" style={{ fontSize: 13, color: "var(--ok)", margin: 0 }}>
        ora {session.title}{summary ? ` · ${summary}` : ""}
      </p>
      <div style={{ marginTop: 8 }}>
        <span className="badge" data-tone="warn">cambiata · cancello e ricreo</span>
      </div>
    </div>
  );
}
