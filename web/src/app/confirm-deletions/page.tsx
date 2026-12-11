"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/v2";
import { DeletionsView, type DeletionItem } from "@/components/v2/piano/WatchScreens";
import { usePianoFlow } from "@/components/v2/piano/pianoFlowStore";
import { weekdayShort } from "@/components/v2/piano/sessionInfo";
import { usePlanDiff, usePlanQuery } from "@/lib/queries";
import { useProgramDraft } from "@/lib/programDrafts";
import { sessionDurationMinutes } from "@/lib/sessionVisuals";
import type { TrainingSession } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

function label(x: { date: string; title: string }) {
  const w = weekdayShort(x.date);
  return `${w.charAt(0)}${w.slice(1).toLowerCase()} ${new Date(`${x.date}T12:00:00`).getDate()}, ${x.title}`;
}

/** Draft mode: a replaced program's sessions leave the watch with it. They cannot be kept
 * one by one (the activation is all-or-nothing), so they are read and confirmed together. */
function DraftDeletions({ id }: { id: string }) {
  const router = useRouter();
  const query = useProgramDraft(id);
  const setAck = usePianoFlow((s) => s.setDraftAck);
  useScreenReady(!query.isPending);
  const v = query.data?.validation;
  if (query.isPending) return <Skeleton height={200} />;
  const items: DeletionItem[] = (v?.impact.removed ?? []).map((x: TrainingSession, i) => ({ id: String(i), label: label(x), sub: `${Math.round(sessionDurationMinutes(x))}′, mai eseguita`, on: true, locked: true }));
  return (
    <DeletionsView
      intro="Sull'orologio non si torna indietro. Attivando il programma tolgo queste sedute: le corse già fatte non le tocco."
      items={items}
      onToggle={() => {}}
      back={`/diff?draft=${id}`}
      onConfirm={() => {
        if (v) setAck(`${id}:${v.token}`);
        router.replace(`/diff?draft=${id}`);
      }}
    />
  );
}

/** Plan mode: each changed workout is deleted and rewritten; each deletion is chosen. */
function PlanDeletions() {
  const router = useRouter();
  const { data: plan } = usePlanQuery();
  const diffQuery = usePlanDiff(plan?.sessions ?? null);
  const { confirmedChanged, changedKey, setConfirmedChanged } = usePianoFlow();
  const changed = diffQuery.data?.changed ?? [];
  const key = changed.map((c) => c.workout.scheduled_workout_id).join(",");
  const [on, setOn] = useState<Set<number> | null>(null);
  useScreenReady(!!diffQuery.data || diffQuery.isError || !plan);
  const selected = on ?? new Set(changedKey === key && confirmedChanged ? confirmedChanged : changed.map((c) => c.workout.scheduled_workout_id));
  const items: DeletionItem[] = changed.map((c) => ({
    id: String(c.workout.scheduled_workout_id),
    label: label(c.workout),
    sub: "Mai eseguita: la riscrivo aggiornata",
    on: selected.has(c.workout.scheduled_workout_id),
  }));
  if (diffQuery.isPending && plan) return <Skeleton height={200} />;
  return (
    <DeletionsView
      intro="Sull'orologio non si torna indietro. Scegli cosa togliere: quello che tieni resta com'è."
      items={items}
      back="/diff"
      onToggle={(id, value) => {
        const next = new Set(selected);
        if (value) next.add(Number(id));
        else next.delete(Number(id));
        setOn(next);
      }}
      onConfirm={() => {
        setConfirmedChanged(key, [...selected]);
        router.replace("/diff");
      }}
    />
  );
}

function Content() {
  const draft = useSearchParams().get("draft");
  return draft ? <DraftDeletions id={draft} /> : <PlanDeletions />;
}

/** `cancellazioni`. */
export default function ConfirmDeletionsPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
