"use client";
import { TrashIcon, CalendarIcon } from "@/components/Icons";
import { AlertTriangleIcon as ScreenSymbol } from "@/components/Icons";

import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/motion/BrandMark";
import { PageHeader } from "@/components/PageHeader";
import { PrimaryButton } from "@/components/motion/primitives";
import { useStartSync } from "@/lib/queries";
import { useSyncFlowStore } from "@/lib/syncFlowStore";
import { capitalize, formatShortDate, numberToItalianWords } from "@/lib/format";
import { useScreenReady } from "@/lib/useScreenReady";

export default function ConfirmDeletionsPage() {
  useScreenReady(true);
  const router = useRouter();
  const changed = useSyncFlowStore((s) => s.changed);
  const markStarted = useSyncFlowStore((s) => s.markStarted);
  const startSync = useStartSync();

  async function confirmRewrite() {
    markStarted();
    const { job_id } = await startSync.mutateAsync({
      to_create: [],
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
    <div style={{ minHeight: "100dvh", background: "var(--rosa-avviso)" }}>
      <div className="detail stack" style={{ minHeight: "100dvh", paddingTop: 24, paddingBottom: 24 }}>
        <div className="detail-head" style={{ justifyContent: "space-between" }}>
          <div className="detail-head-start" style={{ gap: 10 }}>
            <PageHeader backHref="/diff" color="var(--rosso-forte)" />
            <BrandMark height={22} color="var(--rosso-forte)" forceStatic stillZone />
          </div>
          <span className="badge" data-tone="danger">fermo · azione irreversibile</span>
        </div>

        <h1 className="page-title" style={{ color: "var(--rosso-testo)", fontSize: 28 }}>
          <ScreenSymbol className="heading-symbol" aria-hidden="true" />
          {changed.length > 0
            ? `${capitalize(numberToItalianWords(changed.length))} ${changed.length === 1 ? "sessione va" : "sessioni vanno"} cancellate`
            : "Nessuna sessione da cancellare"}
        </h1>

        {changed.length === 0 ? (
          <div className="notice" data-tone="danger">
            <p>Nessuna sessione da confermare.</p>
          </div>
        ) : (
          <>
            <ul className="list">
              {changed.map((change, i) => (
                <li key={i} className="row" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
                    <span className="row-title">{change.session.title}</span>
                    <span className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)" }}>{formatShortDate(change.session.date)}</span>
                  </div>
                  <span className="row-meta" style={{ marginTop: 0 }}>mai eseguita</span>
                </li>
              ))}
            </ul>

            <div className="notice" data-tone="warn">
              <p>
                Nessuna delle {numberToItalianWords(changed.length)} è stata svolta, quindi non perdi nessun dato di attività. Le attività già registrate non le tocco mai.
              </p>
            </div>

            <p className="font-serif-italic" style={{ fontSize: 15, color: "var(--rosso-testo)", margin: 0 }}>
              Garmin non sa modificare un allenamento: per cambiarlo devo cancellarlo e ricrearlo. Se qualcosa va storto a metà, resti senza.
            </p>

            <div style={{ flex: 1 }} />

            <div className="stack" style={{ paddingTop: 12 }}>
              <PrimaryButton data-track="confirm-deletions.confirmrewrite"
                state={startSync.isPending ? "loading" : "idle"}
                onClick={confirmRewrite}
                background="var(--rosso-forte)"
                textColor="var(--crema)"
                fillColor="var(--rosso-forte)"
              >
                <TrashIcon className="action-symbol" aria-hidden="true" />Cancella e ricrea
              </PrimaryButton>
              <button data-track="confirm-deletions.router-push"
                type="button"
                onClick={() => router.push("/diff")}
                className="btn"
                data-block
              >
                <CalendarIcon className="action-symbol" aria-hidden="true" />Lasciale come sono
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
