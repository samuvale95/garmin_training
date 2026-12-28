"use client";

import { hasStoredForm } from "@/lib/storedForm";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Card, EmptyState, ScreenHeader, Skeleton } from "@/components/v2";
import { AppErrorState } from "@/components/v2/global-states";
import { ErrorNotice } from "@/components/ErrorNotice";
import { describeError } from "@/lib/errorText";
import { safeReturnHref } from "@/lib/navigation";
import { useTrainingGoals } from "@/lib/programDrafts";
import { usePlanListQuery } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { GoalCard } from "./GoalCard";
import { GoalForm } from "./GoalForm";
import s from "./goals.module.css";

/** Obiettivi: goals and their evaluations, with or without a race. */
export function GoalsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const returnTo = safeReturnHref(params.get("returnTo"), "");
  const query = useTrainingGoals();
  const programs = usePlanListQuery();
  const [creating, setCreating] = useState(() => params.get("new") === "1" || hasStoredForm("goal:new"));
  const [editing, setEditing] = useState<string | null | undefined>(params.get("edit") ?? undefined);
  useScreenReady(!query.isPending);
  const goals = query.data?.goals ?? [];
  const editingId = editing === undefined ? goals.find((goal) => hasStoredForm(`goal:${goal.id}`))?.id : editing;

  return (
    <div className={s.screen}>
      <ScreenHeader title="Obiettivi" back />
      <p className={s.lead}>Obiettivi e valutazioni, anche senza una gara.</p>

      {!creating && goals.length > 0 && (
        <div className={s.pad}>
          <Button icon="plus" onClick={() => setCreating(true)} data-track="goals.new">
            Nuovo obiettivo
          </Button>
        </div>
      )}

      {creating && (
        <GoalForm
          onSaved={(saved) => {
            setCreating(false);
            if (returnTo) {
              const next = new URL(returnTo, "https://passo.local");
              if (next.pathname === "/week/programs/new") next.searchParams.set("goalId", saved.id);
              router.push(`${next.pathname}${next.search}`);
            }
          }}
          onCancel={() => {
            setCreating(false);
            if (returnTo) router.push(returnTo);
          }}
        />
      )}

      {query.isPending && (
        <Card>
          <Skeleton width="50%" height={18} />
          <Skeleton height={80} radius={14} style={{ marginTop: 12 }} />
        </Card>
      )}
      {query.isError && (query.data
        ? <ErrorNotice advice={describeError(query.error, "Non è stato possibile aggiornare gli obiettivi.")} />
        : <AppErrorState title="Obiettivi non caricati" error={query.error} onRetry={() => query.refetch()} />)}
      {query.data && (goals.length ? (
        goals.map((goal) =>
          editingId === goal.id ? (
            <GoalForm key={goal.id} goal={goal} onSaved={() => setEditing(null)} onCancel={() => setEditing(null)} />
          ) : (
            <GoalCard key={goal.id} goal={goal} programs={programs.data?.plans.map((p) => ({ id: p.id, name: p.name })) ?? []} onEdit={() => setEditing(goal.id)} />
          )
        )
      ) : (
        !creating && (
          <EmptyState
            art="gara"
            title="In quale direzione vuoi andare?"
            body="Puoi preparare una gara, migliorare una prestazione, allenare la forza o mantenere una frequenza sostenibile. Un programma libero può anche restare senza obiettivo."
            action={
              <Button onClick={() => setCreating(true)} data-track="goals.empty-new">
                Definisci un obiettivo
              </Button>
            }
          />
        )
      ))}
    </div>
  );
}
