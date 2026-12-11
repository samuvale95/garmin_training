"use client";

import { useState } from "react";
import { ProgramSheet, ProgramsView, type ActiveProgram, type DraftRow } from "@/components/v2/piano/ProgramScreens";
import { dayMonth } from "@/components/v2/piano/sessionInfo";
import { useDeletePlanById, usePlanListQuery, usePlanQuery, useTogglePlanActive } from "@/lib/queries";
import { draftMessage, useProgramActivationReview, useProgramDrafts, type ProgramDraft } from "@/lib/programDrafts";
import { toDateKey, weekBounds } from "@/lib/sessionVisuals";
import type { PlanSummary } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

const WEEK_MS = 7 * 86_400_000;

function programInfo(plan: PlanSummary, dates: string[]): ActiveProgram {
  if (dates.length === 0) return { id: plan.id, name: plan.name, sub: `${plan.sessions_count} sedute`, pct: null };
  const monday = (k: string) => new Date(`${toDateKey(weekBounds(new Date(`${k}T12:00:00`)).start)}T12:00:00`).getTime();
  const first = monday(dates[0]);
  const last = monday(dates.at(-1)!);
  const total = Math.round((last - first) / WEEK_MS) + 1;
  const now = monday(toDateKey(new Date()));
  const index = Math.round((now - first) / WEEK_MS) + 1;
  const end = plan.goal?.race_date ?? dates.at(-1)!;
  if (index < 1) return { id: plan.id, name: plan.name, sub: `${total} settimane, dal ${dayMonth(dates[0])}`, pct: 0 };
  if (index > total) return { id: plan.id, name: plan.name, sub: `${total} settimane, finito il ${dayMonth(dates.at(-1)!)}`, pct: 100 };
  return { id: plan.id, name: plan.name, sub: `Settimana ${index} di ${total}, fino al ${dayMonth(end)}`, pct: Math.round((index / total) * 100) };
}

function draftRow(d: ProgramDraft): DraftRow {
  const dates = (d.sessions ?? []).map((x) => x.date).sort();
  const weeks = dates.length ? Math.round((new Date(`${dates.at(-1)}T12:00:00`).getTime() - new Date(`${dates[0]}T12:00:00`).getTime()) / WEEK_MS) + 1 : 0;
  const from = d.source === "ai" ? "su misura" : "da file";
  const status =
    d.status === "generating" ? "In creazione" : d.status === "failed" || d.validation?.status === "conflict" ? "Da correggere" : d.status === "active" ? "Attivata" : dates.length ? "Pronta" : "Da completare";
  return { id: d.id, name: d.name, sub: weeks ? `${weeks} ${weeks === 1 ? "settimana" : "settimane"}, ${from}` : from, status };
}

/** `programmi`. */
export default function ProgramsPage() {
  const plans = usePlanListQuery();
  const drafts = useProgramDrafts();
  const { data: planState } = usePlanQuery();
  const toggle = useTogglePlanActive();
  const remove = useDeletePlanById();
  const review = useProgramActivationReview();
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  useScreenReady(!plans.isPending && !drafts.isPending);

  const list = plans.data?.plans ?? [];
  const datesOf = (id: string) => (planState?.sessions ?? []).filter((x) => (x.plan_id ?? "default") === id).map((x) => x.date).sort();
  const infos = list.map((p) => ({ ...programInfo(p, datesOf(p.id)), isActive: p.is_active }));
  const open = infos.find((p) => p.id === openId) ?? null;

  async function onToggle() {
    if (!open) return;
    setSheetError(null);
    try {
      if (open.isActive) {
        await toggle.mutateAsync({ planId: open.id, isActive: false });
      } else {
        const v = await review.mutateAsync(open.id);
        if (v.status === "conflict") {
          setSheetError(`Non posso attivarlo: ${v.conflicts.map(draftMessage).join(" ")}`);
          return;
        }
        await toggle.mutateAsync({ planId: open.id, isActive: true, validationToken: v.token, acknowledgeInsufficientData: v.status === "insufficient_data" });
      }
      setOpenId(null);
    } catch (e) {
      setSheetError(e instanceof Error ? e.message : "Non è riuscito. Riprova.");
    }
  }

  return (
    <ProgramsView
      loading={plans.isPending || drafts.isPending}
      error={plans.isError || drafts.isError ? "Non riesco a caricare i programmi." : null}
      onRetry={() => {
        void plans.refetch();
        void drafts.refetch();
      }}
      active={infos.filter((p) => p.isActive)}
      inactive={infos.filter((p) => !p.isActive)}
      drafts={(drafts.data?.drafts ?? []).filter((d) => d.status !== "active").map(draftRow)}
      onOpen={(id) => {
        setConfirmDelete(false);
        setSheetError(null);
        setOpenId(id);
      }}
      sheet={
        <ProgramSheet
          program={open}
          onClose={() => setOpenId(null)}
          busy={toggle.isPending || remove.isPending || review.isPending}
          error={sheetError}
          confirmDelete={confirmDelete}
          onToggle={onToggle}
          onAskDelete={() => setConfirmDelete(true)}
          onDelete={async () => {
            if (!open) return;
            try {
              await remove.mutateAsync(open.id);
              setOpenId(null);
            } catch {
              setSheetError("Non sono riuscito a eliminarlo. Riprova.");
            }
          }}
        />
      }
    />
  );
}
