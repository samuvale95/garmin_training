"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Button, ChipGroup, ErrorState, Field, Row, RowGroup, ScreenHeader, Sheet, Skeleton } from "@/components/v2";
import { useAddEntry } from "@/components/v2/piano/AddChoices";
import { sportLabel } from "@/components/v2/piano/sessionInfo";
import s from "@/components/v2/piano/piano.module.css";
import { WorkoutEditor } from "@/components/WorkoutEditor";
import { ApiError } from "@/lib/apiClient";
import { capitalize, formatShortDate } from "@/lib/format";
import { describeYamlProblems } from "@/lib/planYaml";
import { draftFailure, useDraftMutation, useProgramDraft, useTrainingGoals } from "@/lib/programDrafts";
import { useStoredForm } from "@/lib/storedForm";
import type { ProgramDraft } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

/** Editing a draft: name, goal, the file or the request, and each session. Activation
 * happens in the preview, after a fresh check. */
export default function EditDraftPage() {
  return (
    <Suspense fallback={null}>
      <EditDraft />
    </Suspense>
  );
}

function EditDraft() {
  const { id } = useParams<{ id: string }>();
  const query = useProgramDraft(id);
  useScreenReady(!query.isPending);
  // The way in (onboarding, a goal) goes back with the draft to its preview.
  const { search } = useAddEntry();
  const preview = `/week/programs/drafts/${id}${search}`;
  const draft = query.data;
  if (query.isPending) {
    return (
      <div style={{ padding: 16, display: "grid", gap: 12 }} aria-busy="true">
        <Skeleton height={44} />
        <Skeleton height={220} radius={26} />
      </div>
    );
  }
  if (!draft || draft.status === "active" || draft.status === "generating") {
    return (
      <>
        <ScreenHeader title="Modifica" back={preview} />
        <ErrorState
          title={draft ? "Ora non si può modificare" : "Non trovo la bozza"}
          body={draft ? "La bozza è già attiva o la proposta è in preparazione." : "Controlla la connessione e riprova."}
          actions={
            <Button href={draft ? preview : "/week/programs"} data-track="draft-edit.leave">
              {draft ? "Torna alla bozza" : "Programmi"}
            </Button>
          }
        />
      </>
    );
  }
  return <DraftForm key={draft.id} draft={draft} preview={preview} reload={() => void query.refetch()} />;
}

function DraftForm({ draft, preview, reload }: { draft: ProgramDraft; preview: string; reload: () => void }) {
  const router = useRouter();
  const goals = useTrainingGoals();
  const edit = useDraftMutation("edit");
  const prompt0 = String(draft.inputs.user_prompt ?? "");
  // A draft changed elsewhere brings new values only into the fields not touched here.
  const form = useStoredForm(`bozza:${draft.id}`, { name: draft.name, goal: draft.goal_id ?? "", yaml: draft.original_yaml ?? "", prompt: prompt0 });
  const { name, goal, yaml, prompt } = form.value;
  const setName = (next: string) => form.set("name", next);
  const setGoal = (next: string) => form.set("goal", next);
  const setYaml = (next: string) => form.set("yaml", next);
  const setPrompt = (next: string) => form.set("prompt", next);
  const [overwriting, setOverwriting] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [leaving, setLeaving] = useState(false);

  // Drafts written as a list of sessions (MCP) have no file to edit.
  const hasYaml = draft.source === "import" && draft.original_yaml != null;
  const yamlChanged = hasYaml && yaml !== draft.original_yaml;
  const promptChanged = draft.source === "ai" && prompt !== prompt0;
  const dirty = yamlChanged || promptChanged || name !== draft.name || goal !== (draft.goal_id ?? "");
  const sessions = draft.sessions ?? [];
  const failure = draftFailure(draft);
  const problems = failure ? describeYamlProblems(failure.details, draft.original_yaml ?? "") : [];
  const nameError = !name.trim() ? "Dai un nome alla bozza." : null;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function patch(fields: Record<string, unknown>): Promise<boolean> {
    if (edit.isPending) return false;
    setError(null);
    setSaved(false);
    try {
      await edit.mutateAsync({ id: draft.id, body: { expected_revision: draft.revision, ...fields } });
      setSaved(true);
      setEditing(null);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        reload();
        setError("La bozza è cambiata altrove: l'ho ricaricata tenendo ciò che hai scritto. Controlla e salva di nuovo.");
      } else {
        setError(e instanceof ApiError ? [e.message, ...e.details].join(" ") : "Non sono riuscito a salvare. Riprova.");
      }
      return false;
    }
  }

  function save(confirmed = false) {
    if (nameError) return;
    // A new text replaces the sessions, including the ones retouched one by one.
    if (yamlChanged && sessions.length > 0 && !confirmed) {
      setOverwriting(true);
      return;
    }
    setOverwriting(false);
    void patch({
      name: name.trim(),
      goal_id: goal || null,
      ...(promptChanged ? { inputs: { ...draft.inputs, user_prompt: prompt.trim() } } : {}),
      ...(yamlChanged ? { original_yaml: yaml } : {}),
    }).then((ok) => {
      if (ok) form.reset(); // the server's spelling of what was just saved
    });
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Modifica la bozza" back onBack={() => (dirty ? setLeaving(true) : router.push(preview))} />
      <div className={s.pad}>
        <Field label="Nome" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} error={nameError} />
        {(goals.data?.goals.length ?? 0) > 0 && (
          <>
            <h2 className={s.lbl}>Obiettivo (facoltativo)</h2>
            <ChipGroup label="Obiettivo, facoltativo" options={[{ value: "", label: "Nessuno" }, ...goals.data!.goals.map((g) => ({ value: g.id, label: g.name }))]} value={goal} onChange={setGoal} />
          </>
        )}
        {hasYaml ? (
          <div className="ui-fld">
            <label className="ui-fld-label" htmlFor="draft-yaml">
              Testo del file
            </label>
            <textarea id="draft-yaml" rows={12} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={yaml} onChange={(e) => setYaml(e.target.value)} data-track="draft-edit.yaml" />
            <span className="ui-fld-hint">Salvando un testo cambiato, le sedute vengono rilette da qui.</span>
          </div>
        ) : draft.source === "ai" ? (
          <div className="ui-fld">
            <label className="ui-fld-label" htmlFor="draft-prompt">
              La tua richiesta
            </label>
            <textarea id="draft-prompt" rows={4} maxLength={4000} value={prompt} onChange={(e) => setPrompt(e.target.value)} data-track="draft-edit.prompt" />
            {promptChanged && sessions.length > 0 && <span className="ui-fld-hint">Cambiando la richiesta, la proposta attuale viene tolta e va rigenerata.</span>}
          </div>
        ) : null}
      </div>

      {problems.length > 0 && (
        <div className={s.alert} role="alert">
          <ul className={s.problems}>
            {problems.map((p, i) => (
              <li key={i}>
                {p.line && !p.text.includes("alla riga") ? <b>Riga {p.line}. </b> : null}
                {p.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      {saved && !dirty && (
        <p className={s.note} role="status">
          Salvato.
        </p>
      )}
      <div className="ui-cta">
        <Button onClick={() => save()} busy={edit.isPending} busyLabel="Salvo…" disabled={!dirty || !!nameError} disabledReason="nessuna_modifica" data-track="draft-edit.save">
          Salva
        </Button>
        <Button variant="secondary" onClick={() => (dirty ? setLeaving(true) : router.push(preview))} data-track="draft-edit.preview">
          Torna all&apos;anteprima
        </Button>
      </div>

      {sessions.length > 0 && (
        <RowGroup label="Sedute">
          {sessions.map((session, i) => (
            <Row
              key={`${session.date}-${i}`}
              label={session.title}
              sub={`${capitalize(formatShortDate(session.date))} · ${sportLabel(session.sport)}`}
              onClick={() => setEditing(i)}
              data-track="draft-edit.session"
            />
          ))}
        </RowGroup>
      )}
      {editing !== null && sessions[editing] && (
        <div className={s.pad}>
          <WorkoutEditor
            key={`${draft.revision}-${editing}`}
            mode="draft"
            draftKey={`${draft.id}-${editing}`}
            session={sessions[editing]}
            busy={edit.isPending}
            onCancel={() => setEditing(null)}
            onSave={(updated) => patch({ sessions: sessions.map((x, i) => (i === editing ? updated : x)) })}
          />
          {sessions.length > 1 && (
            <Button variant="ghost" onClick={() => setRemoving(editing)} data-track="draft-edit.remove">
              Togli questa seduta
            </Button>
          )}
        </div>
      )}

      <Sheet open={removing !== null} onClose={() => setRemoving(null)} title="Togliere la seduta?" track="draft-remove">
        <div className={s.col8}>
          <p className={s.tiny}>Sparisce dalla bozza. Il calendario non cambia.</p>
          <Button
            busy={edit.isPending}
            onClick={async () => {
              const index = removing;
              if (await patch({ sessions: sessions.filter((_, i) => i !== index) })) setRemoving(null);
            }}
            data-track="draft-remove.confirm"
          >
            Togli dalla bozza
          </Button>
          <Button variant="ghost" onClick={() => setRemoving(null)} data-track="draft-remove.cancel">
            Annulla
          </Button>
        </div>
      </Sheet>
      <Sheet open={overwriting} onClose={() => setOverwriting(false)} title="Rileggere le sedute dal testo?" track="draft-overwrite">
        <div className={s.col8}>
          <p className={s.tiny}>Le sedute vengono rifatte dal testo: le modifiche fatte alle singole sedute vanno perse.</p>
          <Button onClick={() => save(true)} data-track="draft-overwrite.confirm">
            Salva e rileggi le sedute
          </Button>
          <Button variant="ghost" onClick={() => setOverwriting(false)} data-track="draft-overwrite.cancel">
            Annulla
          </Button>
        </div>
      </Sheet>
      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Uscire senza salvare?" track="draft-leave">
        <div className={s.col8}>
          <p className={s.tiny}>Le modifiche non salvate vanno perse.</p>
          <Button onClick={() => router.push(preview)} data-track="draft-leave.confirm">
            Esci senza salvare
          </Button>
          <Button variant="ghost" onClick={() => setLeaving(false)} data-track="draft-leave.stay">
            Continua a modificare
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
