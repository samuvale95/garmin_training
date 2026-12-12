"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Button, Card, EmptyState, LineArt, Row, RowGroup, ScreenHeader, Stat, StatGroup } from "@/components/v2";
import { useStartSync, useSyncJobStatus } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useSyncFlowStore } from "@/lib/syncFlowStore";
import { capitalize, formatDuration, formatShortDate, numberToItalianWords } from "@/lib/format";
import { useScreenReady } from "@/lib/useScreenReady";
import type { SyncItemResult } from "@/lib/types";
import s from "./sync.module.css";

export interface ResultData {
  total: number;
  items: SyncItemResult[];
  durationMs?: number | null;
}

/** Summary of a finished calendar write: what landed, what stayed behind, retry. */
export function ResultScreen() {
  const router = useRouter();
  const jobId = useSearchParams().get("job");
  const { data: liveStatus } = useSyncJobStatus(jobId);
  const history = usePassoStore((st) => st.writeJobHistory);
  const flow = useSyncFlowStore();
  const startSync = useStartSync();

  const status = liveStatus ?? history.find((h) => h.jobId === jobId);
  useScreenReady(!!status);

  if (!status) {
    return (
      <div className={s.screen}>
        <ScreenHeader title="Esito" back="/week" />
        <EmptyState art="vuoto" title="Nessun risultato" body="Non c’è niente da mostrare per questa sincronizzazione." />
      </div>
    );
  }

  const failed = status.items.filter((i) => i.status === "failed");

  async function retryFailed() {
    const failedKeys = new Set(failed.map((f) => `${f.date}|${f.title}`));
    const toCreate = flow.toCreate.filter((x) => failedKeys.has(`${x.date}|${x.title}`));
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
    <div className={s.screen}>
      <ScreenHeader title="Esito" back="/week" />
      <ResultBody
        data={{ total: status.total, items: status.items, durationMs: "durationMs" in status ? status.durationMs : null }}
        onRetry={retryFailed}
        retrying={startSync.isPending}
        onDone={() => router.push("/week")}
      />
      {startSync.isError && (
        <p className={s.alert} role="alert">
          Non sono riuscito a riprovare. Riprova tra poco.
        </p>
      )}
    </div>
  );
}

export function ResultBody({ data, onRetry, retrying, onDone }: { data: ResultData; onRetry: () => void; retrying: boolean; onDone: () => void }) {
  const { items, total, durationMs } = data;
  const succeeded = items.filter((i) => i.status === "ok").length;
  const failed = items.filter((i) => i.status === "failed");
  const created = items.filter((i) => i.kind === "create" && i.status === "ok").length;
  const replaced = items.filter((i) => i.kind === "replace" && i.status === "ok").length;

  return (
    <>
      <Card variant={failed.length ? "warn" : "ok"} aria-label="Sedute scritte sul calendario">
        <div className={s.hero}>
          <div className={s.heroText}>
            <div className="t-lbl">scritte sul calendario</div>
            <p className={s.big}>
              {succeeded}
              <small>/{total}</small>
            </p>
            <p className={s.verdict}>{failed.length === 0 ? "Il blocco è pronto." : "Quasi tutto pronto."}</p>
          </div>
          <LineArt name={failed.length === 0 ? "arrivo" : "saltata"} size={104} className={s.art} />
        </div>
      </Card>

      {failed.length > 0 && (
        <RowGroup label={failed.length === 1 ? "Una è rimasta indietro" : `${capitalize(numberToItalianWords(failed.length))} sono rimaste indietro`}>
          {failed.map((item, i) => (
            <Row key={i} label={item.title} sub={<span className={s.err}>{item.error ?? "Motivo non specificato."}</span>} value={formatShortDate(item.date)} />
          ))}
        </RowGroup>
      )}

      <Card>
        <StatGroup columns={durationMs != null ? 3 : 2}>
          {durationMs != null && <Stat value={formatDuration(durationMs)} label="durata" />}
          <Stat value={replaced} label="cancellate" />
          <Stat value={created} label="create" />
        </StatGroup>
      </Card>

      <div className={s.actions}>
        {failed.length > 0 && (
          <Button icon="sync" busy={retrying} busyLabel="Riprovo…" onClick={onRetry} data-track="sync.result.retryfailed">
            Riprova solo queste {numberToItalianWords(failed.length)}
          </Button>
        )}
        <Button variant={failed.length ? "secondary" : "primary"} onClick={onDone} data-track="sync.result.router-push">
          Guarda la settimana
        </Button>
      </div>
    </>
  );
}
