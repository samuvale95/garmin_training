"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button, ChipGroup, Field, ScreenHeader, Segmented, Sheet, Skeleton } from "@/components/v2";
import { isQuotaError } from "@/lib/apiClient";
import { describeError, type ErrorAdvice } from "@/lib/errorText";
import { ErrorNotice } from "@/components/ErrorNotice";
import { formatShortDate } from "@/lib/format";
import { useDraftMutation, useTrainingGoals } from "@/lib/programDrafts";
import { useCredits, usePlanListQuery } from "@/lib/queries";
import { toDateKey } from "@/lib/sessionVisuals";
import type { Credits, DraftInput, DraftKind } from "@/lib/types";
import { useAddEntry } from "./AddChoices";
import { Lbl } from "./bits";
import { GenerationStage } from "./CreateScreens";
import { dayMonth } from "./sessionInfo";
import s from "./piano.module.css";
import { currentDayKey, useTodayKey } from "@/lib/today";

const STORAGE = "passo-new:ai";
const MAX_PROMPT = 4000;

export const AI_SPORTS = [
  { value: "running", label: "Corsa" },
  { value: "cycling", label: "Bici" },
  { value: "swimming", label: "Nuoto" },
  { value: "strength_training", label: "Forza" },
  { value: "calisthenics", label: "Corpo libero" },
] as const;

const EXAMPLES: Record<DraftKind, string[]> = {
  session: ["Ripetute brevi per la velocità", "Corsa lenta, niente di duro", "Forza per le gambe senza attrezzi", "Un'ora di bici con qualche salita"],
  program: ["Voglio preparare i 10 km con 3 uscite a settimana", "Riprendo a correre dopo uno stop, con calma", "Corsa e forza insieme, 4 giorni", "Migliorare nel nuoto, 2 volte a settimana"],
};

const DURATIONS = [
  { value: "0", label: "Libera" },
  { value: "30", label: "30′" },
  { value: "45", label: "45′" },
  { value: "60", label: "60′" },
  { value: "90", label: "90′" },
];

interface Form {
  kind: DraftKind;
  prompt: string;
  date: string;
  sport: string;
  minutes: string;
  sports: string[];
  goalId: string | null;
  /** Session destination: a program id, "new", or null for the default. */
  target: string | null;
  /** Ties a retry of the same request to the draft already created. */
  request: { key: string; id: string } | null;
}

function load(goalId: string | null): Form {
  const base: Form = {
    kind: goalId ? "program" : "session",
    prompt: "",
    date: currentDayKey(),
    sport: "running",
    minutes: "45",
    sports: ["running"],
    goalId,
    target: null,
    request: null,
  };
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE) ?? "null") as Partial<Form> | null;
    return saved ? { ...base, ...saved, ...(goalId ? { goalId } : {}) } : base;
  } catch {
    return base;
  }
}

/** What one generation costs and what is left: a session is an AI edit (weekly), a
 * program is an AI plan (monthly). */
export function aiCredit(credits: Credits | undefined, kind: DraftKind) {
  if (!credits) return null;
  const bucket = kind === "session" ? credits.edits : credits.plan;
  const left = credits.unlimited ? null : Math.max(0, bucket.limit - bucket.used);
  const name = kind === "session" ? "modifica AI della settimana" : "piano AI del mese";
  return { left, limit: bucket.limit, name, back: dayMonth(toDateKey(new Date(bucket.resets_at))) };
}

export function creditSentence(credit: NonNullable<ReturnType<typeof aiCredit>>): string {
  if (credit.left === null) return "Il tuo account non ha limiti di crediti AI.";
  if (credit.left === 0) return `Crediti finiti: tornano il ${credit.back}.`;
  return `Usa 1 ${credit.name}: te ne ${credit.left === 1 ? "resta 1" : `restano ${credit.left}`} di ${credit.limit}.`;
}

/** Free text plus a few guided fields, for one session or a program. Not a chat: one
 * request, a confirmation for the credit, then a draft to review. */
export function AiRequest() {
  const router = useRouter();
  const client = useQueryClient();
  const { goalId, search, back } = useAddEntry();
  const [form, setForm] = useState<Form>(() => load(goalId));
  const credits = useCredits();
  const goals = useTrainingGoals();
  const plans = usePlanListQuery();
  const create = useDraftMutation("create");
  const generate = useDraftMutation("generate");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorAdvice | string | null>(null);
  const [touched, setTouched] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE, JSON.stringify(form));
    } catch {
      /* the form still works, it just won't survive a reload */
    }
  }, [form]);

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const session = form.kind === "session";
  const today = useTodayKey();
  const credit = aiCredit(credits.data, form.kind);
  const spent = credit?.left === 0;
  const active = plans.data?.plans.filter((p) => p.is_active) ?? [];
  const target = form.target === "new" || active.some((p) => p.id === form.target) ? form.target! : (active[0]?.id ?? "new");
  const activeGoals = goals.data?.goals.filter((g) => g.status === "active") ?? [];

  const errors = {
    prompt: !form.prompt.trim() ? "Scrivi cosa vuoi fare." : null,
    date: session && (!form.date || form.date < today) ? "Scegli oggi o un giorno futuro." : null,
    sports: !session && form.sports.length === 0 ? "Scegli almeno uno sport." : null,
  };

  function review() {
    setTouched(true);
    setError(null);
    if (errors.prompt) return promptRef.current?.focus();
    if (errors.date || errors.sports) return;
    setConfirm(true);
  }

  function body(): DraftInput {
    const user_prompt = form.prompt.trim();
    if (session) {
      const sport = AI_SPORTS.find((x) => x.value === form.sport)?.label ?? "Allenamento";
      return {
        name: `${sport} del ${formatShortDate(form.date)}`,
        source: "ai",
        kind: "session",
        ...(target === "new" ? { mode: "new" as const } : { mode: "merge" as const, target_plan_id: target }),
        inputs: { user_prompt, start_date: form.date, sports: [form.sport], ...(form.minutes !== "0" ? { duration_minutes: Number(form.minutes) } : {}) },
      };
    }
    const goal = activeGoals.find((g) => g.id === form.goalId);
    return {
      name: goal?.name ?? "Programma su richiesta",
      source: "ai",
      kind: "program",
      mode: "new",
      goal_id: goal?.id ?? null,
      inputs: { user_prompt, sports: form.sports },
    };
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const payload = body();
    const key = JSON.stringify(payload);
    const request = form.request?.key === key ? form.request : { key, id: crypto.randomUUID() };
    set({ request });
    try {
      let draft = await create.mutateAsync({ body: { ...payload, request_id: request.id } });
      const needsGeneration = draft.status !== "generating" && draft.status !== "active" && !draft.sessions?.length;
      if (needsGeneration) draft = await generate.mutateAsync({ id: draft.id, body: { expected_revision: draft.revision } });
      sessionStorage.removeItem(STORAGE);
      router.replace(`/week/programs/drafts/${draft.id}${search}`);
    } catch (e) {
      setBusy(false);
      setConfirm(false);
      if (isQuotaError(e)) {
        client.invalidateQueries({ queryKey: ["credits"] });
        setError("Crediti AI finiti. La richiesta è salvata: puoi usare un altro modo.");
        return;
      }
      setError(describeError(e, "Non sono riuscito a mandare la richiesta. Riprova."));
    }
  }

  if (busy) return <GenerationStage step={0} done={false} />;

  return (
    <div className={s.screen}>
      <ScreenHeader title="Chiedi all'AI" back={back} />
      <div className={s.pad}>
        <Segmented
          label="Cosa ti serve"
          options={[
            { value: "session", label: "Una seduta" },
            { value: "program", label: "Un programma" },
          ]}
          value={form.kind}
          onChange={(kind) => set({ kind })}
          track="ai.kind"
        />
        <div className="ui-fld">
          <label className="ui-fld-label" htmlFor="ai-prompt">
            Cosa vuoi fare?
          </label>
          <textarea
            id="ai-prompt"
            ref={promptRef}
            rows={4}
            maxLength={MAX_PROMPT}
            value={form.prompt}
            placeholder={session ? "Per esempio: ripetute brevi, ho 45 minuti" : "Per esempio: preparare i 10 km in 3 giorni a settimana"}
            aria-invalid={touched && errors.prompt ? true : undefined}
            aria-describedby={touched && errors.prompt ? "ai-prompt-error" : undefined}
            onChange={(e) => set({ prompt: e.target.value })}
            data-track="ai.prompt"
          />
          {touched && errors.prompt && (
            <span className="ui-fld-error" id="ai-prompt-error" role="alert">
              {errors.prompt}
            </span>
          )}
        </div>
        <Lbl>Esempi</Lbl>
        <div className="ui-chips" role="group" aria-label="Richieste di esempio">
          {EXAMPLES[form.kind].map((example, i) => (
            <button key={example} type="button" className={`ui-chip ${s.example}`} onClick={() => set({ prompt: example })} data-track={`ai.example.${i}`}>
              {example}
            </button>
          ))}
        </div>

        {session ? (
          <>
            <Field label="Giorno" type="date" min={today} value={form.date} onChange={(e) => set({ date: e.target.value })} error={touched ? errors.date : null} />
            <Lbl>Sport</Lbl>
            <ChipGroup label="Sport" options={AI_SPORTS} value={form.sport as (typeof AI_SPORTS)[number]["value"]} onChange={(sport) => set({ sport })} track="ai.sport" />
            <Lbl>Durata massima</Lbl>
            <Segmented label="Durata massima" options={DURATIONS} value={form.minutes} onChange={(minutes) => set({ minutes })} track="ai.minutes" />
            {active.length > 0 && (
              <>
                <Lbl>Dove la metto</Lbl>
                <ChipGroup
                  label="Dove la metto"
                  options={[...active.map((p) => ({ value: p.id, label: p.name })), { value: "new", label: "A parte" }]}
                  value={target}
                  onChange={(value) => set({ target: value })}
                />
              </>
            )}
          </>
        ) : (
          <>
            <Lbl>Sport</Lbl>
            <ChipGroup multiple label="Sport del programma" options={AI_SPORTS} value={form.sports as (typeof AI_SPORTS)[number]["value"][]} onChange={(sports) => set({ sports })} track="ai.sports" />
            {touched && errors.sports && (
              <p className={s.fieldError} role="alert">
                {errors.sports}
              </p>
            )}
            {activeGoals.length > 0 && (
              <>
                <Lbl>Obiettivo (facoltativo)</Lbl>
                <ChipGroup
                  label="Obiettivo, facoltativo"
                  options={[{ value: "", label: "Nessuno" }, ...activeGoals.map((g) => ({ value: g.id, label: g.name }))]}
                  value={activeGoals.some((g) => g.id === form.goalId) ? form.goalId! : ""}
                  onChange={(value) => set({ goalId: value || null })}
                />
              </>
            )}
            <p className={s.tiny} style={{ marginTop: 12 }}>
              Il programma parte da domani e rispetta i giorni che hai indicato come disponibili.
            </p>
          </>
        )}
      </div>

      <div className={`${s.pad} ${s.mt}`} role="status">
        {credit ? <p className={s.quota}>{creditSentence(credit)}</p> : credits.isError ? <p className={s.tiny}>Non riesco a leggere i crediti: il conto lo fa comunque il server.</p> : <Skeleton height={46} radius={18} />}
      </div>

      <ErrorNotice advice={error} className={s.alert} />
      <div className="ui-cta">
        <Button onClick={review} disabled={spent} disabledReason="credito_finito" data-track="ai.continue">
          {error ? "Riprova" : "Continua"}
        </Button>
        {(spent || error) && (
          <Button variant="secondary" href={back} data-track="ai.other-way">
            Scegli un altro modo
          </Button>
        )}
        {!session && !spent && (
          <Button variant="ghost" href="/week/programs/new/su-misura" data-track="ai.guided">
            Preferisco rispondere a domande
          </Button>
        )}
      </div>

      <Sheet open={confirm} onClose={() => setConfirm(false)} title="Genero la proposta?" track="ai-confirm">
        <div className={s.col8}>
          <p className={s.tiny}>{credit ? creditSentence(credit) : "La generazione usa 1 credito AI."} Se non riesce, il credito non viene scalato.</p>
          <p className={s.tiny}>Ottieni una bozza da controllare: nel calendario non cambia nulla finché non la attivi.</p>
          <Button onClick={() => void submit()} data-track="ai.confirm">
            {credit?.left === null ? "Genera" : "Usa 1 credito e genera"}
          </Button>
          <Button variant="ghost" onClick={() => setConfirm(false)} data-track="ai.cancel">
            Non ora
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
