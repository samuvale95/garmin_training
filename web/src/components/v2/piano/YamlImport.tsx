"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChipGroup } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { describeError, type ErrorAdvice } from "@/lib/errorText";
import { useDraftMutation } from "@/lib/programDrafts";
import { describeYamlProblems, downloadText, samplePlanYaml, type YamlProblem } from "@/lib/planYaml";
import { useParsePlanText, usePlanListQuery } from "@/lib/queries";
import type { DraftMode, TrainingSession } from "@/lib/types";
import { useAddEntry, YAML_STORAGE } from "./AddChoices";
import { Lbl } from "./bits";
import { ImportView } from "./ProgramScreens";
import s from "./piano.module.css";

interface Stored {
  name: string;
  yaml: string;
  mode?: DraftMode;
  target?: string | null;
  request?: { key: string; id: string } | null;
}

function load(): Stored | null {
  try {
    return JSON.parse(sessionStorage.getItem(YAML_STORAGE) ?? "null") as Stored | null;
  } catch {
    return null;
  }
}

const MODES = [
  { value: "new", label: "Nuovo programma" },
  { value: "merge", label: "Aggiungi a uno che ho" },
  { value: "replace", label: "Sostituisci uno che ho" },
] as const;

/** Reads the file with the server's own rules (POST /plan/parse), then creates the draft. */
export function YamlImport() {
  const router = useRouter();
  const { search, back } = useAddEntry();
  const [stored, setStored] = useState<Stored | null>(load);
  const [sessions, setSessions] = useState<TrainingSession[] | null>(null);
  const [problems, setProblems] = useState<YamlProblem[]>([]);
  const [error, setError] = useState<ErrorAdvice | string | null>(null);
  const parse = useParsePlanText();
  const create = useDraftMutation("create");
  const plans = usePlanListQuery();
  const { mutateAsync: parseText } = parse;
  /** Only the answer for the last text counts. */
  const latest = useRef("");

  useEffect(() => {
    try {
      if (stored) sessionStorage.setItem(YAML_STORAGE, JSON.stringify(stored));
    } catch {
      /* the file still works, it just won't survive a reload */
    }
  }, [stored]);

  const check = useCallback(
    async (yaml: string) => {
      latest.current = yaml;
      setError(null);
      setProblems([]);
      setSessions(null);
      try {
        const parsed = await parseText(yaml);
        if (latest.current !== yaml) return;
        if (parsed.sessions.length === 0) setError("Nel file non trovo sedute.");
        else setSessions(parsed.sessions);
      } catch (e) {
        if (latest.current !== yaml) return;
        // 422 lists the lines to fix; 413 and the rest are said as a whole.
        if (e instanceof ApiError && e.status !== 413 && e.details.length > 0) setProblems(describeYamlProblems(e.details, yaml));
        else setError(describeError(e, "Non riesco a leggere il file. Controlla la connessione e riprova."));
      }
    },
    [parseText]
  );

  // A reload (or the recovery card) finds the file already here: read it again.
  const restored = useRef(stored?.yaml);
  useEffect(() => {
    const yaml = restored.current;
    restored.current = undefined;
    if (yaml) void Promise.resolve().then(() => check(yaml));
  }, [check]);

  const list = plans.data?.plans ?? [];
  const mode: DraftMode = list.length > 0 ? (stored?.mode ?? "new") : "new";
  const target = list.find((p) => p.id === stored?.target)?.id ?? null;

  async function onFile(file: File) {
    if (file.size > 2 * 1024 * 1024) {
      // Nothing of the file read before stays on screen: «Crea la bozza» must never
      // send the previous one as if it were this one.
      latest.current = "";
      sessionStorage.removeItem(YAML_STORAGE);
      setStored(null);
      setSessions(null);
      setProblems([]);
      setError("Il file è troppo grande (massimo 2 MB). Dividilo in parti più piccole e riprova.");
      return;
    }
    let yaml: string;
    try {
      yaml = await file.text();
    } catch {
      setError("Non riesco a leggere il file. Riprova.");
      return;
    }
    setStored((v) => ({ ...v, name: file.name.replace(/\.ya?ml$/i, ""), yaml }));
    await check(yaml);
  }

  async function onCreate() {
    if (!stored || create.isPending) return;
    setError(null);
    if (mode !== "new" && !target) {
      setError("Scegli il programma.");
      return;
    }
    const payload = {
      name: stored.name.trim().slice(0, 200) || "Il mio piano",
      source: "import" as const,
      kind: "program" as const,
      mode,
      ...(mode !== "new" ? { target_plan_id: target } : {}),
      inputs: { file_name: stored.name },
      original_yaml: stored.yaml,
    };
    const key = JSON.stringify(payload);
    const request = stored.request?.key === key ? stored.request : { key, id: crypto.randomUUID() };
    setStored({ ...stored, request });
    try {
      const draft = await create.mutateAsync({ body: { ...payload, request_id: request.id } });
      sessionStorage.removeItem(YAML_STORAGE);
      router.push(`/week/programs/drafts/${draft.id}${search}`);
    } catch (e) {
      setError(describeError(e, "Non sono riuscito a creare la bozza. Riprova."));
    }
  }

  return (
    <ImportView
      back={back}
      file={stored ? { name: stored.name, yaml: stored.yaml } : null}
      parsing={parse.isPending}
      saving={create.isPending}
      sessions={sessions}
      problems={problems}
      error={error}
      destination={
        list.length > 0 ? (
          <div className={s.pad}>
            <Lbl>Dove le metto</Lbl>
            <ChipGroup label="Dove le metto" options={MODES} value={mode} onChange={(value) => setStored((v) => v && { ...v, mode: value })} track="import.mode" />
            {mode !== "new" && (
              <>
                <Lbl>Quale programma</Lbl>
                <ChipGroup label="Quale programma" options={list.map((p) => ({ value: p.id, label: p.name }))} value={target} onChange={(value) => setStored((v) => v && { ...v, target: value })} />
              </>
            )}
          </div>
        ) : undefined
      }
      onFile={(file) => void onFile(file)}
      onText={(yaml) => {
        setStored((v) => ({ ...v, name: v?.name ?? "Piano incollato", yaml }));
        void check(yaml);
      }}
      onSample={() => downloadText(samplePlanYaml(), "esempio-passo.yaml")}
      onCreate={() => void onCreate()}
    />
  );
}
