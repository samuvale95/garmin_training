"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "@/lib/apiClient";
import { refreshPlan } from "@/lib/queries";
import type { ActivationReceipt, Availability, DraftInput, DraftValidation, ProgramDraft } from "@/lib/types";

export const GOAL_TYPES = { race: "Gara (Strada o Trail)", performance: "Prestazione", fitness: "Forma fisica", strength: "Forza", consistency: "Costanza", maintenance: "Mantenimento" } as const;
export type GoalType = keyof typeof GOAL_TYPES;
export interface TrainingGoal {
  id: string; revision: number; type: GoalType; name: string; description?: string | null; sports: string[]; priority: "primary" | "secondary";
  status: "active" | "completed" | "archived"; deadline?: string | null; review_date?: string | null; review_interval_days: number;
  baseline?: { value?: number; recorded_at?: string; source?: string } | null;
  success_criterion?: { metric?: string; target?: number; unit?: string } | null;
  race_date?: string | null; distance_km?: number | null; elevation_gain_m?: number | null; target_time_seconds?: number | null; linked_program_ids: string[];
}
export interface GoalEvaluation {
  id?: string; evaluated_at?: string; created_at?: string; goal_revision?: number; status: string; execution?: Record<string, unknown>; progress?: Record<string, unknown>; quality?: Record<string, unknown>; evidence?: unknown; summary?: string;
}
export type ProgramConstraints = Availability;
export type { DraftInput, DraftValidation, ProgramDraft };
const listKeys = [["plan-state"], ["plans-list"], ["plan-drafts"], ["training-goals"]];
/** `live`: keep asking while the screen waits for a draft made elsewhere (an assistant over MCP). */
// Drafts are also written from outside this browser (an assistant over MCP, another
// device): a cached answer is shown at once but always read again (`staleTime: 0`).
export function useProgramDrafts({ live = false }: { live?: boolean } = {}) {
  return useQuery({ queryKey: ["plan-drafts"], queryFn: ({ signal }) => apiGet<{ drafts: ProgramDraft[] }>("/plan/drafts", undefined, signal), staleTime: 0, refetchOnWindowFocus: live, refetchInterval: live ? 15_000 : false });
}
export function useProgramDraft(id: string) { return useQuery({ queryKey: ["plan-draft", id], queryFn: ({ signal }) => apiGet<ProgramDraft>(`/plan/drafts/${id}`, undefined, signal), staleTime: 0, enabled: !!id, refetchInterval: q => q.state.data?.status === "generating" ? 1500 : false }); }
export function useDraftMutation(action: "create" | "edit" | "generate" | "validate") {
  const client = useQueryClient();
  return useMutation({ networkMode: "always", mutationFn: (arg: { id?: string; body: unknown }) => {
    const path = arg.id ? `/plan/drafts/${arg.id}` : "/plan/drafts";
    return action === "edit" ? apiPatch<ProgramDraft>(path, arg.body) : apiPost<ProgramDraft>(action === "create" ? path : `${path}/${action}`, arg.body);
  }, onSuccess: async (data, arg) => {
    // A read of this draft started before the server committed would land afterwards and
    // put the old draft back: the check just done would vanish, and «Attiva» with it.
    if (data?.id) {
      await client.cancelQueries({ queryKey: ["plan-draft", data.id] });
      client.setQueryData(["plan-draft", data.id], data);
    }
    // The answer is the draft itself: only an id the answer doesn't carry needs a re-read.
    if (arg.id && arg.id !== data?.id) client.invalidateQueries({ queryKey: ["plan-draft", arg.id] });
    if (action === "generate") client.invalidateQueries({ queryKey: ["credits"] });
    for (const queryKey of listKeys) client.invalidateQueries({ queryKey });
  }});
}

/** The explicit activation: success only once the server has committed it, and the plan
 * has been read again. A 409 means something changed: validate and confirm again. */
export function useActivateDraft() {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (arg: { id: string; revision: number; token: string; acknowledge: boolean }) =>
      apiPost<ActivationReceipt>(`/plan/drafts/${arg.id}/activate`, { expected_revision: arg.revision, validation_token: arg.token, acknowledge_insufficient_data: arg.acknowledge }),
    onSuccess: async (_receipt, arg) => {
      for (const queryKey of [["plan-draft", arg.id], ["plan-drafts"], ["plans-list"], ["training-goals"], ["plan-diff"], ["garmin-push"]]) client.invalidateQueries({ queryKey });
      await refreshPlan(client);
    },
  });
}

/** Where a draft came from, in the user's words. */
export function draftOrigin(draft: Pick<ProgramDraft, "channel" | "source">): string {
  const channel = draft.channel ?? (draft.source === "ai" ? "ai" : "yaml");
  return channel === "mcp" ? "Dal tuo assistente" : channel === "ai" ? "Con l'AI" : "Da file";
}

/** A draft's failure as a message and the list of what to fix. */
export function draftFailure(draft: Pick<ProgramDraft, "error">): { message: string; details: string[] } | null {
  const { error } = draft;
  if (!error) return null;
  if (typeof error === "string") return { message: error, details: [] };
  return { message: error.message, details: (error.details ?? []).map((d) => draftMessage(d as string | Record<string, unknown>)) };
}
export function useDeleteProgramDraft() {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (id: string) => apiDelete<{ deleted: boolean; id: string }>(`/plan/drafts/${id}`),
    onMutate: async (id: string) => {
      await client.cancelQueries({ queryKey: ["plan-drafts"] });
      const previous = client.getQueryData<{ drafts: ProgramDraft[] }>(["plan-drafts"]);
      if (previous) {
        client.setQueryData<{ drafts: ProgramDraft[] }>(["plan-drafts"], {
          ...previous,
          drafts: previous.drafts.filter((d) => d.id !== id),
        });
      }
      return { previous };
    },
    onError: (_err, _id, context) => {
      if (context?.previous) {
        client.setQueryData(["plan-drafts"], context.previous);
      }
    },
    onSuccess: (_, id) => {
      client.removeQueries({ queryKey: ["plan-draft", id] });
      for (const queryKey of listKeys) client.invalidateQueries({ queryKey });
    },
  });
}

export function useTrainingGoals() { return useQuery({ queryKey: ["training-goals"], queryFn: ({ signal }) => apiGet<{ goals: TrainingGoal[] }>("/goals", undefined, signal) }); }
export function useSaveTrainingGoal() {
  const client = useQueryClient();
  return useMutation({ mutationFn: (arg: { id?: string; body: unknown }) => arg.id ? apiPatch<TrainingGoal>(`/goals/${arg.id}`, arg.body) : apiPost<TrainingGoal>("/goals", arg.body), onSuccess: () => client.invalidateQueries({ queryKey: ["training-goals"] }) });
}
export function useDeleteTrainingGoal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ deleted: boolean; id: string }>(`/goals/${id}`),
    onMutate: async (id: string) => {
      await client.cancelQueries({ queryKey: ["training-goals"] });
      const previous = client.getQueryData<{ goals: TrainingGoal[] }>(["training-goals"]);
      if (previous) {
        client.setQueryData<{ goals: TrainingGoal[] }>(["training-goals"], {
          ...previous,
          goals: previous.goals.filter((g) => g.id !== id),
        });
      }
      return { previous };
    },
    onError: (_err, _id, context) => {
      if (context?.previous) {
        client.setQueryData(["training-goals"], context.previous);
      }
    },
    onSuccess: (_, id) => {
      client.removeQueries({ queryKey: ["goal-evaluations", id] });
      client.invalidateQueries({ queryKey: ["training-goals"] });
      client.invalidateQueries({ queryKey: ["plan-state"] });
    },
  });
}
export function useGoalEvaluations(id: string) { return useQuery({ queryKey: ["goal-evaluations", id], queryFn: ({ signal }) => apiGet<{ evaluations: GoalEvaluation[] }>(`/goals/${id}/evaluations`, undefined, signal), enabled: !!id }); }
export function useEvaluateGoal() { const client = useQueryClient(); return useMutation({ mutationFn: (id: string) => apiPost<GoalEvaluation>(`/goals/${id}/evaluations`, {}), onSuccess: (_, id) => client.invalidateQueries({ queryKey: ["goal-evaluations", id] }) }); }
export function useProgramConstraints() { return useQuery({ queryKey: ["plan-constraints"], queryFn: ({ signal }) => apiGet<ProgramConstraints>("/plan/constraints", undefined, signal) }); }
export function useSaveProgramConstraints() { const client = useQueryClient(); return useMutation({ mutationFn: (body: unknown) => apiPut<ProgramConstraints>("/plan/constraints", body), onSuccess: (data) => client.setQueryData(["plan-constraints"], data) }); }
export function draftMessage(value: string | Record<string, unknown>): string { return typeof value === "string" ? value : String(value.message ?? value.reason ?? value.description ?? JSON.stringify(value)); }
export function useProgramActivationReview() { return useMutation({ mutationFn: (id: string) => apiPost<DraftValidation>(`/plan/${id}/activation-review`, {}) }); }
export function useProgramGoalLinks(id: string) { return useQuery({ queryKey: ["program-goal-links", id], queryFn: ({ signal }) => apiGet<{ context_revision: number; primary_goal_id: string | null; contributing_goal_ids: string[] }>(`/plan/${id}/goals`, undefined, signal), enabled: !!id }); }
export function useSaveProgramGoalLinks() { const client=useQueryClient();return useMutation({ mutationFn: ({ id, body }: { id: string; body: unknown })=>apiPut(`/plan/${id}/goals`,body),onSuccess:(_,arg)=>{client.invalidateQueries({queryKey:["program-goal-links",arg.id]});client.invalidateQueries({queryKey:["training-goals"]});} }); }
