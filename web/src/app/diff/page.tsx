"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DiffView, type DiffRow } from "@/components/v2/piano/WatchScreens";
import { usePianoFlow } from "@/components/v2/piano/pianoFlowStore";
import { weekdayShort } from "@/components/v2/piano/sessionInfo";
import { usePlanDiff, usePlanQuery, useStartSync } from "@/lib/queries";
import { useDraftMutation, useProgramDraft } from "@/lib/programDrafts";
import { useScreenReady } from "@/lib/useScreenReady";
import type { TrainingSession } from "@/lib/types";

function short(x: { date: string; title: string }) {
  const d = new Date(`${x.date}T12:00:00`);
  return `${weekdayShort(x.date).charAt(0)}${weekdayShort(x.date).slice(1).toLowerCase()} ${d.getDate()}, ${x.title}`;
}

function listSub(xs: { date: string; title: string }[]) {
  if (xs.length === 0) return undefined;
  const head = xs.slice(0, 2).map(short).join("; ");
  return xs.length > 2 ? `${head} e altre ${xs.length - 2}` : head;
}

/** Draft mode: what activating the draft changes, then activation (the automatic push
 * writes it to the watch). */
function DraftDiff({ id }: { id: string }) {
  const router = useRouter();
  const query = useProgramDraft(id);
  const activate = useDraftMutation("activate");
  const ack = usePianoFlow((s) => s.draftAck);
  const [error, setError] = useState<string | null>(null);
  const [insufficientAck, setInsufficientAck] = useState(false);
  useScreenReady(!query.isPending);
  const draft = query.data;
  const v = draft?.validation ?? null;
  const removed = v?.impact.removed ?? [];
  const ackKey = v ? `${id}:${v.token}` : null;
  const deletionsOk = removed.length === 0 || ack === ackKey;
  const rows: DiffRow[] | null = v
    ? [
        { kind: "add", count: v.impact.added.length, sub: listSub(v.impact.added) },
        ...(removed.length ? [{ kind: "delete" as const, count: removed.length, sub: deletionsOk ? listSub(removed) : "Da confermare una per una", href: `/confirm-deletions?draft=${id}` }] : []),
        { kind: "keep", count: v.impact.preserved.length },
      ]
    : null;
  const stale = !!draft && !v;

  return (
    <DiffView
      intro="Ecco cosa cambio sul calendario del tuo orologio quando attivo il programma."
      rows={rows}
      notes={v?.missing_data?.length ? [`Mancano alcuni dati per un controllo completo: ${v.missing_data.join(", ")}.`] : []}
      ack={v?.status === "insufficient_data" ? { label: "Ho capito cosa non ho potuto controllare", checked: insufficientAck, onChange: setInsufficientAck } : null}
      error={error ?? (query.isError ? "Non riesco a leggere la bozza." : stale ? "La bozza è cambiata: torna indietro e controllala di nuovo." : null)}
      onRetry={query.isError ? () => query.refetch() : undefined}
      busy={activate.isPending}
      canWrite={!!v && v.status !== "conflict" && deletionsOk && (v.status !== "insufficient_data" || insufficientAck)}
      blockedReason={!deletionsOk ? "cancellazioni_da_confermare" : "controllo_necessario"}
      back={`/week/programs/drafts/${id}`}
      onWrite={async () => {
        if (!draft || !v) return;
        setError(null);
        try {
          await activate.mutateAsync({ id: draft.id, body: { expected_revision: draft.revision, validation_token: v.token, acknowledge_insufficient_data: insufficientAck } });
          router.replace("/watch-sync");
        } catch (e) {
          setError(e instanceof Error ? e.message : "Non sono riuscito ad attivarlo. La bozza è salva: riprova.");
          void query.refetch();
        }
      }}
    />
  );
}

/** Plan mode: the active plan against the watch calendar, then a write job. */
function PlanDiff() {
  const router = useRouter();
  const { data: plan, isHydrated } = usePlanQuery();
  const diffQuery = usePlanDiff(plan?.sessions ?? null);
  const startSync = useStartSync();
  const { confirmedChanged, changedKey } = usePianoFlow();
  const diff = plan ? diffQuery.data : undefined;
  const empty = isHydrated && (!plan || plan.sessions.length === 0);
  useScreenReady(!!diff || diffQuery.isError || empty);
  const key = diff ? diff.changed.map((c) => c.workout.scheduled_workout_id).join(",") : null;
  const confirmed = key && changedKey === key ? confirmedChanged ?? [] : null;
  const changedToWrite = diff && confirmed ? diff.changed.filter((c) => confirmed.includes(c.workout.scheduled_workout_id)) : [];

  const rows: DiffRow[] | null = empty
    ? []
    : diff
      ? [
          { kind: "add", count: diff.to_create.length, sub: listSub(diff.to_create) },
          ...(diff.changed.length
            ? [
                { kind: "change" as const, count: diff.changed.length, sub: listSub(diff.changed.map((c) => c.session)) },
                {
                  kind: "delete" as const,
                  count: confirmed ? changedToWrite.length : diff.changed.length,
                  sub: confirmed ? "Le vecchie versioni, confermate" : "Le vecchie versioni: da confermare",
                  href: "/confirm-deletions",
                },
              ]
            : []),
        ]
      : null;
  const total = (diff?.to_create.length ?? 0) + changedToWrite.length;

  return (
    <DiffView
      intro={empty ? "Non c'è un piano attivo da scrivere sull'orologio." : diff && diff.to_create.length + diff.changed.length === 0 ? "Il calendario dell'orologio è già uguale al piano." : "Ecco cosa cambio sul calendario del tuo orologio."}
      rows={rows}
      notes={diff && diff.changed.length && !confirmed ? ["Per cambiare una seduta sull'orologio devo cancellarla e riscriverla: conferma prima le cancellazioni."] : []}
      error={diffQuery.isError ? "Non riesco a confrontare il piano con l'orologio." : startSync.isError ? "Non sono riuscito ad avviare la scrittura. Riprova." : null}
      onRetry={diffQuery.isError ? () => diffQuery.refetch() : undefined}
      busy={startSync.isPending}
      canWrite={total > 0}
      back="/week"
      onWrite={async () => {
        if (!diff) return;
        const started = await startSync.mutateAsync({
          to_create: diff.to_create as TrainingSession[],
          changed: changedToWrite.map((c) => ({
            session: c.session,
            scheduled_workout_id: c.workout.scheduled_workout_id,
            workout_id: c.workout.workout_id,
            workout_date: c.workout.date,
            workout_sport: c.workout.sport,
            workout_title: c.workout.title,
          })),
        }).catch(() => null);
        if (started) router.push(`/watch-sync?job=${started.job_id}`);
      }}
    />
  );
}

function DiffContent() {
  const draft = useSearchParams().get("draft");
  return draft ? <DraftDiff id={draft} /> : <PlanDiff />;
}

/** `invio_diff`. */
export default function DiffPage() {
  return (
    <Suspense fallback={null}>
      <DiffContent />
    </Suspense>
  );
}
