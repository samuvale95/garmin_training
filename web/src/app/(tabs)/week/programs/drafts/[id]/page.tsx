"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, ScreenHeader, Skeleton } from "@/components/v2";
import { DraftFailed, DraftView, GenerationStage, type DraftWeek } from "@/components/v2/piano/CreateScreens";
import { draftMessage, useDeleteProgramDraft, useDraftMutation, useProgramDraft, type ProgramDraft } from "@/lib/programDrafts";
import { isQuotaError } from "@/lib/apiClient";
import { sessionDistanceKm, toDateKey, weekBounds } from "@/lib/sessionVisuals";
import type { SkeletonWeek } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

function skeletonWeeks(sk: unknown): SkeletonWeek[] {
  const list = Array.isArray(sk) ? sk : sk && typeof sk === "object" && Array.isArray((sk as { weeks?: unknown }).weeks) ? (sk as { weeks: unknown[] }).weeks : [];
  return list.filter((w): w is SkeletonWeek => !!w && typeof w === "object" && typeof (w as SkeletonWeek).target_minutes === "number");
}

function weeksOf(draft: ProgramDraft): { rows: DraftWeek[]; minutes: number[] } {
  const by = new Map<string, { n: number; km: number }>();
  for (const x of draft.sessions ?? []) {
    const k = toDateKey(weekBounds(new Date(`${x.date}T12:00:00`)).start);
    const w = by.get(k) ?? { n: 0, km: 0 };
    w.n += 1;
    w.km += sessionDistanceKm(x);
    by.set(k, w);
  }
  const keys = [...by.keys()].sort();
  return {
    rows: keys.map((k, i) => {
      const w = by.get(k)!;
      return { label: `Settimana ${i + 1}`, value: `${w.n} ${w.n === 1 ? "seduta" : "sedute"}, ${Math.round(w.km)} km` };
    }),
    minutes: keys.map((k) => Math.round(by.get(k)!.km)),
  };
}

function axisFor(n: number): string[] {
  if (n <= 1) return ["S1"];
  const mid = Math.ceil(n / 2);
  return n > 2 ? ["S1", `S${mid}`, `S${n}`] : ["S1", `S${n}`];
}

/** `generazione_piano` while the job runs, then `bozza`. */
export default function DraftPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const query = useProgramDraft(id);
  const validate = useDraftMutation("validate");
  const generate = useDraftMutation("generate");
  const remove = useDeleteProgramDraft();
  const [error, setError] = useState<string | null>(null);
  const [outro, setOutro] = useState(false);
  const [sawGenerating, setSawGenerating] = useState(false);
  const draft = query.data;
  useScreenReady(!query.isPending);

  const generating = draft?.status === "generating";
  if (generating && !sawGenerating) setSawGenerating(true);
  if (sawGenerating && draft && !generating && draft.status !== "failed" && !outro) setOutro(true);

  useEffect(() => {
    if (!outro) return;
    queryClient.invalidateQueries({ queryKey: ["credits"] });
    const t = window.setTimeout(() => setSawGenerating(false), 1800);
    return () => window.clearTimeout(t);
  }, [outro, queryClient]);

  if (query.isPending) {
    return (
      <div style={{ padding: 16, display: "grid", gap: 12 }} aria-busy="true">
        <Skeleton height={44} />
        <Skeleton height={140} radius={26} />
        <Skeleton height={160} radius={26} />
      </div>
    );
  }
  if (query.isError || !draft) {
    return (
      <>
        <ScreenHeader title="Bozza" back="/week/programs" />
        <ErrorState
          title="Non trovo la bozza"
          body="Potrebbe essere stata eliminata. Le altre bozze sono in Programmi."
          actions={
            <>
              <Button icon="sync" onClick={() => query.refetch()} busy={query.isFetching} data-track="draft.retry-read">
                Riprova
              </Button>
              <Button variant="ghost" href="/week/programs" data-track="draft.programs">
                Programmi
              </Button>
            </>
          }
        />
      </>
    );
  }

  if (generating || (sawGenerating && outro)) {
    return <GenerationStage step={1} done={!generating} onLeave={() => router.push("/week/programs")} />;
  }

  if (draft.status === "failed" && !(draft.sessions ?? []).length) {
    const message = typeof draft.error === "string" ? draft.error : draft.error?.message ?? "Qualcosa è andato storto.";
    return (
      <DraftFailed
        message={draft.source === "ai" ? message : `Il file non va: ${message}`}
        busy={generate.isPending}
        onRetry={
          draft.source === "ai"
            ? async () => {
                setError(null);
                try {
                  await generate.mutateAsync({ id: draft.id, body: { expected_revision: draft.revision } });
                  await query.refetch();
                } catch (e) {
                  setError(isQuotaError(e) ? "Il piano su misura di questo mese è già stato usato." : e instanceof Error ? e.message : "Riprova tra poco.");
                }
              }
            : undefined
        }
      />
    );
  }

  const sk = skeletonWeeks(draft.skeleton);
  const { rows, minutes } = weeksOf(draft);
  const volume = sk.length > 1
    ? { values: sk.map((w) => w.target_minutes), axis: axisFor(sk.length), label: "Minuti a settimana fino all'obiettivo" }
    : minutes.length > 0
      ? { values: minutes, axis: axisFor(minutes.length), label: "Km a settimana" }
      : null;
  const v = draft.validation;
  const conflicts = v?.status === "conflict" ? v.conflicts.map(draftMessage) : [];

  return (
    <DraftView
      name={draft.name}
      volume={volume}
      conflicts={conflicts}
      warnings={(v?.warnings ?? []).map(draftMessage)}
      weeks={rows}
      error={error}
      busy={validate.isPending}
      canActivate={(draft.sessions ?? []).length > 0 && draft.status !== "active"}
      editHref={`/week/programs/drafts/${draft.id}/modifica`}
      onActivate={async () => {
        setError(null);
        try {
          const checked = await validate.mutateAsync({ id: draft.id, body: { expected_revision: draft.revision } });
          if (checked.validation?.status === "conflict") return;
          router.push(`/diff?draft=${draft.id}`);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Non riesco a controllare la bozza. Riprova.");
        }
      }}
      onDelete={async () => {
        try {
          await remove.mutateAsync(draft.id);
          router.push("/week/programs");
        } catch {
          setError("Non sono riuscito a eliminarla. Riprova.");
        }
      }}
    />
  );
}
