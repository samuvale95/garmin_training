"use client";

import { useState } from "react";
import { ProgramSheet, ProgramsView, type ActiveProgram, type DraftRow } from "@/components/v2/piano/ProgramScreens";
import { dayMonth } from "@/components/v2/piano/sessionInfo";
import { confirmationsOf } from "@/lib/confirmations";
import { useAllProgramsPlan, useDeletePlanById, usePlanListQuery, useTogglePlanActive } from "@/lib/queries";
import { draftMessage, useProgramActivationReview, useProgramDrafts, type ProgramDraft, draftOrigin } from "@/lib/programDrafts";
import { toDateKey, weekBounds } from "@/lib/sessionVisuals";
import { useTodayKey } from "@/lib/today";
import { ApiError } from "@/lib/apiClient";
import type { DraftValidation, PlanSummary } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

const WEEK_MS = 7 * 86_400_000;

function programInfo(plan: PlanSummary, dates: string[], today: string): ActiveProgram {
  if (dates.length === 0) return { id: plan.id, name: plan.name, sub: `${plan.sessions_count} sedute`, pct: null };
  const monday = (k: string) => new Date(`${toDateKey(weekBounds(new Date(`${k}T12:00:00`)).start)}T12:00:00`).getTime();
  const first = monday(dates[0]);
  const last = monday(dates.at(-1)!);
  const total = Math.round((last - first) / WEEK_MS) + 1;
  const now = monday(today);
  const index = Math.round((now - first) / WEEK_MS) + 1;
  const end = plan.goal?.race_date ?? dates.at(-1)!;
  if (index < 1) return { id: plan.id, name: plan.name, sub: `${total} settimane, dal ${dayMonth(dates[0])}`, pct: 0 };
  if (index > total) return { id: plan.id, name: plan.name, sub: `${total} settimane, finito il ${dayMonth(dates.at(-1)!)}`, pct: 100 };
  return { id: plan.id, name: plan.name, sub: `Settimana ${index} di ${total}, fino al ${dayMonth(end)}`, pct: Math.round((index / total) * 100) };
}

function draftRow(d: ProgramDraft): DraftRow {
  const dates = (d.sessions ?? []).map((x) => x.date).sort();
  const weeks = dates.length ? Math.round((new Date(`${dates.at(-1)}T12:00:00`).getTime() - new Date(`${dates[0]}T12:00:00`).getTime()) / WEEK_MS) + 1 : 0;
  const from = draftOrigin(d);
  const status =
    d.status === "generating" ? "In creazione" : d.status === "failed" || d.validation?.status === "conflict" ? "Da correggere" : d.status === "active" ? "Attivata" : dates.length ? "Pronta" : "Da completare";
  return { id: d.id, name: d.name, sub: weeks ? `${from} · ${weeks} ${weeks === 1 ? "settimana" : "settimane"}` : from, status };
}

/** `programmi`. */
export default function ProgramsPage() {
  const today = useTodayKey();
  const plans = usePlanListQuery();
  const drafts = useProgramDrafts();
  const planState = useAllProgramsPlan();
  const toggle = useTogglePlanActive();
  const remove = useDeletePlanById();
  const review = useProgramActivationReview();
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ planId: string; check: DraftValidation } | null>(null);
  useScreenReady(!plans.isPending && !drafts.isPending);

  const list = plans.data?.plans ?? [];
  const sessionsOf = (id: string) => (planState.data?.sessions ?? []).filter((x) => (x.plan_id ?? "default") === id);
  const infos = list.map((p) => ({ ...programInfo(p, sessionsOf(p.id).map((x) => x.date).sort(), today), isActive: p.is_active }));
  const open = infos.find((p) => p.id === openId) ?? null;

  /** Checks a reactivation. True when there is nothing to read first. */
  async function checkActivation(planId: string): Promise<DraftValidation | null> {
    const check = await review.mutateAsync(planId);
    if (check.status === "conflict") {
      setPending(null);
      setSheetError(`Non posso attivarlo: ${check.conflicts.map(draftMessage).join(" ")}`);
      return null;
    }
    if (confirmationsOf(check).length > 0 || check.warnings.length > 0) {
      setPending({ planId, check });
      return null;
    }
    return check;
  }

  async function activate(planId: string, check: DraftValidation) {
    await toggle.mutateAsync({ planId, isActive: true, validationToken: check.token, acknowledgeInsufficientData: confirmationsOf(check).length > 0 });
    setPending(null);
    setOpenId(null);
  }

  function fail(e: unknown) {
    setSheetError(e instanceof Error ? e.message : "Non è riuscito. Riprova.");
  }

  async function onToggle() {
    if (!open) return;
    setSheetError(null);
    try {
      if (open.isActive) {
        await toggle.mutateAsync({ planId: open.id, isActive: false });
        setOpenId(null);
        return;
      }
      const check = await checkActivation(open.id);
      if (check) await activate(open.id, check);
    } catch (e) {
      fail(e);
    }
  }

  async function onConfirmActivation() {
    if (!pending) return;
    setSheetError(null);
    try {
      await activate(pending.planId, pending.check);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) return fail(e);
      // Something moved since the check: read the new one and ask again.
      setPending(null);
      try {
        const check = await checkActivation(pending.planId);
        if (check) setPending({ planId: pending.planId, check });
        setSheetError((current) => current ?? "Il calendario è cambiato: ho ricontrollato. Conferma di nuovo.");
      } catch (again) {
        fail(again);
      }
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
        setPending(null);
        setOpenId(id);
      }}
      sheet={
        <ProgramSheet
          program={open}
          sessions={open ? sessionsOf(open.id) : []}
          sessionsLoading={planState.isPending}
          sessionsError={planState.isError}
          onRetrySessions={() => void planState.refetch()}
          onClose={() => {
            setPending(null);
            setOpenId(null);
          }}
          busy={toggle.isPending || remove.isPending || review.isPending}
          error={sheetError}
          confirmDelete={confirmDelete}
          onToggle={onToggle}
          activationReview={pending && pending.planId === open?.id ? { missing: pending.check.missing_data, warnings: pending.check.warnings.map(draftMessage) } : null}
          onConfirmActivation={() => void onConfirmActivation()}
          onCancelActivation={() => setPending(null)}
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
