"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Card, Sheet } from "@/components/v2";
import { downloadText, serializePlanToYaml } from "@/lib/planYaml";
import { discardLegacyPlan, downloadLegacyPlan, legacyPlanStatus, missingLegacySessions, readLegacyPlans } from "@/lib/legacyPlan";
import { useAllProgramsPlan, useCacheOwner } from "@/lib/queries";
import { OptionLink } from "./bits";
import s from "./piano.module.css";

/** Where the YAML screen keeps its file between reloads. */
export const YAML_STORAGE = "passo-new:yaml";

/** How the user got to an "add" screen: the first run or Piano. Kept in the URL, so a
 * reload and the back arrow still lead to the right place. */
export function useAddEntry() {
  const params = useSearchParams();
  const fromOnboarding = params.get("from") === "onboarding";
  const goalId = params.get("goalId");
  const query = new URLSearchParams();
  if (fromOnboarding) query.set("from", "onboarding");
  if (goalId) query.set("goalId", goalId);
  const search = query.toString() ? `?${query.toString()}` : "";
  return { fromOnboarding, goalId, search, back: fromOnboarding ? "/onboarding" : `/week/programs/new${search}` };
}

/** The four ways to add training, the same in the first run and in Piano. None of them
 * needs a watch or Strava; only the first one needs the AI. */
export function AddChoices({ search = "" }: { search?: string }) {
  return (
    <div className={`${s.pad} ${s.col8} ${s.mt}`}>
      <OptionLink icon="spark" title="Chiedi all'AI" sub="Scrivi cosa vuoi. Ti avviso prima di usare un credito." href={`/week/programs/new/ai${search}`} track="add.ai" />
      <OptionLink icon="file" title="Carica un file YAML" sub="Il piano del tuo allenatore o scritto da te" href={`/week/programs/new/importa${search}`} track="add.yaml" />
      <OptionLink icon="link" title="Collega Claude, Codex o Gemini" sub="Prepara la bozza, la confermi tu" href={`/week/programs/new/mcp${search}`} track="add.mcp" />
      <OptionLink icon="edit" title="Inserisco a mano" sub="Data, sport, titolo e fasi" href={`/week/new/libera${search}`} track="add.manual" />
    </div>
  );
}

/** Recover only sessions missing from a fresh read of the account's calendar. */
export function LegacyPlanRecovery() {
  const router = useRouter();
  const owner = useCacheOwner();
  const owned = typeof window !== "undefined" && legacyPlanStatus(localStorage, owner) === "owned";
  const { data: plan, dataUpdatedAt, isFetchedAfterMount, isFetching, isError } = useAllProgramsPlan(owned, true);
  const [dropped, setDropped] = useState(false);
  const [confirm, setConfirm] = useState(false);
  if (!owned || dropped) return null;
  const copy = readLegacyPlans(localStorage, owner);
  const checked = isFetchedAfterMount && !isFetching && !isError && dataUpdatedAt > 0 && plan !== undefined;
  const candidates = checked ? copy.flatMap((entry, index) => {
    const missing = missingLegacySessions(entry.sessions ?? [], plan?.sessions ?? []);
    const yaml = missing.length ? serializePlanToYaml(missing, entry.goal) : !entry.sessions?.length ? entry.yamlText : null;
    return yaml ? [{ index, yaml, count: missing.length }] : [];
  }) : [];

  function openDraft(yaml: string) {
    try {
      sessionStorage.setItem(YAML_STORAGE, JSON.stringify({ name: "Piano recuperato.yaml", yaml }));
      router.push("/week/programs/new/importa");
    } catch {
      downloadText(yaml, "piano-recuperato.yaml");
    }
  }

  return (
    <Card variant="warn">
      <div className={s.b15}>Copia del piano su questo dispositivo</div>
      {checked && copy.some((entry) => entry.sessions?.length) && !candidates.length && (
        <p className={s.tiny}>Le sedute della copia sono già nel tuo account.</p>
      )}
      <div className={`${s.col8} ${s.mtS}`}>
        {candidates.map(({ index, count, yaml }) => (
          <Button key={index} variant="secondary" onClick={() => openDraft(yaml)} data-track="recovery.reload">
            Importa come bozza{candidates.length > 1 ? ` · Copia ${index + 1}` : ""}{count ? ` (${count} ${count === 1 ? "seduta" : "sedute"})` : ""}
          </Button>
        ))}
        <Button variant="ghost" icon="download" onClick={() => downloadLegacyPlan(localStorage, owner)} data-track="recovery.download">
          Scarica la copia
        </Button>
        <Button variant="ghost" onClick={() => setConfirm(true)} data-track="recovery.discard">
          Elimina la copia
        </Button>
      </div>
      <Sheet open={confirm} onClose={() => setConfirm(false)} title="Eliminare la copia?" track="recovery-sheet">
        <div className={s.col8}>
          <p className={s.tiny}>La copia viene eliminata da questo dispositivo. Se vuoi tenerla, scaricala prima.</p>
          <Button
            onClick={() => {
              if (legacyPlanStatus(localStorage, owner) === "owned") discardLegacyPlan(localStorage);
              setDropped(true);
              setConfirm(false);
            }}
            data-track="recovery.discard-confirm"
          >
            Elimina la copia
          </Button>
          <Button variant="ghost" onClick={() => setConfirm(false)} data-track="recovery.discard-cancel">
            Annulla
          </Button>
        </div>
      </Sheet>
    </Card>
  );
}
