"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, Skeleton } from "@/components/v2";
import { ApiError, apiPost } from "@/lib/apiClient";
import { confirm as hapticConfirm } from "@/lib/haptics";
import { useProgramDraft } from "@/lib/programDrafts";
import { GARMIN_PUSH_KEY, PLANS_LIST_KEY, resetPlanHydration, useGarminStatus } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { useMounted } from "@/lib/hydration";
import { GOAL_KINDS, useOnboarding } from "./onboardingStore";
import { PlanReadyView } from "./PlanReady";
import s from "./onboarding.module.css";

/** /onboarding/pronto: the draft made by the generation step, activated on request
 * (POST /plan/drafts/{id}/activate). The server then pushes the sessions to the watch. */
export function PlanReadyScreen() {
  const router = useRouter();
  const client = useQueryClient();
  const st = useOnboarding();
  const draft = useProgramDraft(st.draftId ?? "");
  const garmin = useGarminStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useMounted();
  useScreenReady(mounted && (!st.draftId || draft.isSuccess || draft.isError));

  if (!mounted) return null;

  if (!st.draftId) {
    return (
      <div className={s.screen} style={{ justifyContent: "center" }}>
        <ErrorState title="Nessun piano in preparazione" body="Rispondi alle ultime domande e lo creo." actions={<Button href="/onboarding/livello" data-track="onboarding.pronto.restart">Torna alle domande</Button>} />
      </div>
    );
  }
  if (draft.isPending) {
    return (
      <div className={s.screen} style={{ padding: 16, gap: 16 }}>
        <Skeleton width={220} height={28} />
        <Skeleton height={200} radius={26} />
        <Skeleton height={180} radius={26} />
      </div>
    );
  }
  if (draft.isError || !draft.data) {
    return (
      <div className={s.screen} style={{ justifyContent: "center" }}>
        <ErrorState title="Non riesco a leggere il piano" body="La bozza è salvata. Riprova tra poco." actions={<Button data-track="onboarding.pronto.retry" onClick={() => void draft.refetch()}>Riprova</Button>} />
      </div>
    );
  }

  const d = draft.data;
  const kind = GOAL_KINDS.find((g) => g.value === st.goalKind);
  const goal = kind && kind.km != null && st.raceDate ? { name: st.raceName.trim() || kind.label, raceDate: st.raceDate } : null;

  async function activate() {
    if (!d.validation) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost(`/plan/drafts/${d.id}/activate`, {
        expected_revision: d.revision,
        validation_token: d.validation.token,
        acknowledge_insufficient_data: d.validation.status === "insufficient_data",
      });
      hapticConfirm();
      // The active plan is read again from the server on the next screen.
      resetPlanHydration();
      client.invalidateQueries({ queryKey: PLANS_LIST_KEY });
      client.invalidateQueries({ queryKey: GARMIN_PUSH_KEY });
      client.invalidateQueries({ queryKey: ["plan-drafts"] });
      st.remember({ finished: true });
      router.replace("/today");
    } catch (err) {
      setBusy(false);
      setError(err instanceof ApiError ? err.message : "Non sono riuscito ad attivare il piano. Riprova.");
    }
  }

  return (
    <PlanReadyView
      sessions={d.sessions}
      goal={goal}
      validation={d.validation}
      watch={garmin.data?.connected ?? false}
      busy={busy}
      error={error}
      onActivate={activate}
      draftHref={`/week/programs/drafts/${d.id}`}
    />
  );
}
