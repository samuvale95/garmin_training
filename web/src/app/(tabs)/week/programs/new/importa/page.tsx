"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ImportView } from "@/components/v2/piano/ProgramScreens";
import { useParsePlanText } from "@/lib/queries";
import { useDraftMutation } from "@/lib/programDrafts";
import { useScreenReady } from "@/lib/useScreenReady";

/** `importa`: read the file with the rules, then a draft to check. */
export default function ImportPage() {
  useScreenReady(true);
  const router = useRouter();
  const parse = useParsePlanText();
  const create = useDraftMutation("create");
  const [file, setFile] = useState<{ name: string; yaml: string; summary: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(f: File) {
    setError(null);
    let text: string;
    try {
      text = await f.text();
    } catch {
      setError("Non riesco a leggere il file. Riprova.");
      return;
    }
    setFile({ name: f.name, yaml: text, summary: "Lo leggo…" });
    try {
      const parsed = await parse.mutateAsync(text);
      const dates = parsed.sessions.map((x) => x.date).sort();
      const weeks = dates.length ? Math.round((new Date(`${dates.at(-1)}T12:00:00`).getTime() - new Date(`${dates[0]}T12:00:00`).getTime()) / (7 * 86_400_000)) + 1 : 0;
      setFile({ name: f.name, yaml: text, summary: dates.length ? `${weeks} ${weeks === 1 ? "settimana trovata" : "settimane trovate"}, ${parsed.sessions.length} sedute` : "Nessuna seduta trovata" });
      if (!dates.length) setError("Nel file non trovo sedute. Controlla che sia il programma giusto.");
    } catch (e) {
      setFile({ name: f.name, yaml: text, summary: "Non riesco a leggerlo" });
      setError(e instanceof Error ? `Il file non va: ${e.message}` : "Il file non va. Scegline un altro.");
    }
  }

  async function onCreate() {
    if (!file) return;
    setError(null);
    try {
      const draft = await create.mutateAsync({
        body: { name: file.name.replace(/\.ya?ml$/i, ""), source: "import", mode: "new", inputs: { file_name: file.name }, original_yaml: file.yaml },
      });
      router.push(`/week/programs/drafts/${draft.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Non sono riuscito a creare la bozza. Riprova.");
    }
  }

  return <ImportView file={file && { name: file.name, summary: file.summary }} parsing={parse.isPending} saving={create.isPending} error={error} onFile={onFile} onCreate={onCreate} />;
}
