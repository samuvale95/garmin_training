"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorState, Icon, ScreenHeader, Sheet, Skeleton } from "@/components/v2";
import { RunnerAnim } from "@/components/v2/RunnerAnim";
import { SessionFigure } from "@/components/v2/SessionFigure";
import { useOnboarding } from "@/components/v2/onboarding/onboardingStore";
import { confirmationsOf, ticksNeeded } from "@/lib/confirmations";
import { ApiError, isQuotaError } from "@/lib/apiClient";
import { describeError, type ErrorAdvice } from "@/lib/errorText";
import { ErrorNotice } from "@/components/ErrorNotice";
import { capitalize, formatFullDate, formatShortDate } from "@/lib/format";
import { confirm as hapticConfirm } from "@/lib/haptics";
import { describeYamlProblems } from "@/lib/planYaml";
import { draftFailure, draftMessage, draftOrigin, useActivateDraft, useDeleteProgramDraft, useDraftMutation, useProgramDraft } from "@/lib/programDrafts";
import { useCredits, useGarminStatus, usePlanListQuery } from "@/lib/queries";
import { useQueryClient } from "@tanstack/react-query";
import { sessionDistanceKm, sessionDurationMinutes, shiftDateKey } from "@/lib/sessionVisuals";
import type { DraftValidation, ProgramDraft, ReviewIssue, TrainingSession } from "@/lib/types";
import { LegacyPlanRecovery, useAddEntry } from "./AddChoices";
import { aiCredit, creditSentence } from "./AiRequest";
import { Lbl } from "./bits";
import { GenerationStage } from "./CreateScreens";
import { dayMonth, minutesLabel, sessionDetailMetrics, sessionPhases, sportLabel } from "./sessionInfo";
import { formatDistanceNumber } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";
import s from "./piano.module.css";
import { currentDayKey, useTodayKey } from "@/lib/today";

const mondayOf = (key: string) => shiftDateKey(key, -((new Date(`${key}T12:00:00`).getDay() + 6) % 7));

function issueText(issue: string | ReviewIssue): string {
  if (typeof issue === "string") return issue;
  const message = draftMessage(issue);
  return issue.date ? `${capitalize(formatShortDate(issue.date))}: ${message}` : message;
}

function SessionItem({ session }: { session: TrainingSession }) {
  const units = useDisplayUnits();
  const minutes = sessionDurationMinutes(session);
  const phases = session.steps.length ? sessionPhases(session, sessionDetailMetrics(session, units), units) : [];
  return (
    <li>
      <details>
        <summary data-track="draft.session">
          <span>
            {session.title}
            <small>
              {capitalize(formatShortDate(session.date))} · {sportLabel(session.sport)}
              {phases.length && minutes > 0 ? ` · ${minutesLabel(minutes)}` : ""}
            </small>
          </span>
          <Icon name="chev" size={16} />
        </summary>
        {session.description && <p className={s.tiny}>{session.description}</p>}
        {phases.length > 0 ? (
          <ul className={s.phaseList}>
            {phases.map((phase, i) => (
              <li key={i}>
                <b>{phase.label}</b>
                {/* In «6 × 800 m» the pace is the repetition's: before the recovery, not after it. */}
                {(phase.label.includes(" × ") ? [phase.pace, phase.detail] : [phase.detail, phase.pace]).filter(Boolean).map((part) => ` · ${part}`).join("")}
                {phase.steps.length > 0 && (
                  <ul>
                    {phase.steps.map((step, j) => (
                      <li key={j}>{[step.label, step.detail, step.pace].filter(Boolean).join(" · ")}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.tiny}>Senza fasi: segui la descrizione.</p>
        )}
      </details>
    </li>
  );
}

/** Said after an activation that did not go through; `changes` is what differs from the check read. */
export interface DraftNotice {
  text: string;
  changes: string[];
}

export interface DraftPreviewViewProps {
  draft: ProgramDraft;
  back: string;
  /** The program the sessions join or replace. */
  targetName: string | null;
  checking: boolean;
  /** The current check; null while it runs or after it failed. */
  review: DraftValidation | null;
  acknowledged: boolean;
  onAcknowledge: (value: boolean) => void;
  error: ErrorAdvice | string | null;
  notice: DraftNotice | null;
  activating: boolean;
  editHref: string;
  onCheck: () => void;
  onActivate: () => void;
  onDelete: () => void;
  children?: ReactNode;
}

/** The one preview for every road (AI, file, assistant): dates, origin, phases, totals,
 * what changes in the calendar, conflicts and warnings, then an explicit "Attiva". */
export function DraftPreviewView({ draft, back, targetName, checking, review, acknowledged, onAcknowledge, error, notice, activating, editHref, onCheck, onActivate, onDelete, children }: DraftPreviewViewProps) {
  const units = useDisplayUnits();
  const sessions = [...(draft.sessions ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const weeks = new Map<string, TrainingSession[]>();
  for (const x of sessions) weeks.set(mondayOf(x.date), [...(weeks.get(mondayOf(x.date)) ?? []), x]);
  const hours = sessions.reduce((sum, x) => sum + (x.steps.length ? sessionDurationMinutes(x) : 0), 0) / 60;
  const km = sessions.reduce((sum, x) => sum + (x.sport === "running" ? sessionDistanceKm(x) : 0), 0);
  const conflicts = review?.conflicts ?? [];
  const missing = review?.missing_data ?? [];
  const notes = review?.notes ?? [];
  const tick = ticksNeeded(review);
  const eligible = !!review && sessions.length > 0 && conflicts.length === 0 && (!tick || acknowledged);
  // The button that was pressed is at the bottom: bring what changed into view.
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice) noticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [notice]);
  const destination =
    draft.mode === "new" ? "Diventa un nuovo programma" : draft.mode === "merge" ? `Si aggiunge a «${targetName ?? "un programma"}»` : `Sostituisce «${targetName ?? "un programma"}»`;

  return (
    <div className={s.screen}>
      <ScreenHeader title={draft.name} sub="Bozza da controllare" back={back} />
      {notice && (
        <div className={s.changed} role="status" ref={noticeRef}>
          <p>{notice.text}</p>
          {notice.changes.length > 0 && (
            <ul className={s.problems}>
              {notice.changes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Card>
        {sessions.length === 1 ? (
          <div className={s.single}>
            <div>
              <div className="t-lbl">{draftOrigin(draft)}</div>
              <div className={s.b15}>{destination}</div>
            </div>
            <SessionFigure session={sessions[0]} />
          </div>
        ) : (
          <>
            <div className="t-lbl">{draftOrigin(draft)}</div>
            <div className={s.b15}>{destination}</div>
          </>
        )}
        {sessions.length > 0 && (
          <>
            <p className={s.tiny}>
              {sessions.length === 1 ? formatFullDate(sessions[0].date) : `Dal ${dayMonth(sessions[0].date)} al ${dayMonth(sessions.at(-1)!.date)}`}
            </p>
            <div className={`${s.totals} ${s.mt}`}>
              <div>
                <b>{sessions.length}</b>
                <span>{sessions.length === 1 ? "seduta" : "sedute"}</span>
              </div>
              <div>
                <b>{weeks.size}</b>
                <span>{weeks.size === 1 ? "settimana" : "settimane"}</span>
              </div>
              {hours > 0 && (
                <div>
                  <b>{hours.toLocaleString("it-IT", { maximumFractionDigits: 1 })}</b>
                  <span>ore</span>
                </div>
              )}
              {km > 0 && (
                <div>
                  <b>{formatDistanceNumber(km, units, 0)}</b>
                  <span>{units} di corsa</span>
                </div>
              )}
            </div>
          </>
        )}
        {draft.generation_result && draft.generation_result.source !== "ai" && <p className={s.tiny}>Scritto con le regole di Passo, senza AI: il credito non è stato usato.</p>}
      </Card>

      {checking && (
        <p className={s.note} role="status">
          Controllo il calendario…
        </p>
      )}
      {conflicts.length > 0 && (
        <Card variant="warn">
          <div className={s.b15} role="alert">
            <Icon name="alert" size={16} /> Da correggere prima di attivare
          </div>
          <ul className={s.problems}>
            {conflicts.map((c, i) => (
              <li key={i}>{issueText(c)}</li>
            ))}
          </ul>
        </Card>
      )}
      {review && (
        <Card variant="flat">
          <div style={{ padding: "12px 0" }}>
            <div className="t-lbl">Cosa cambia nel calendario</div>
            <p className={s.tiny}>
              Aggiunge {review.impact.added.length}, toglie {review.impact.removed.length}, lascia {review.impact.preserved.length}.
            </p>
            {review.impact.removed.length > 0 && (
              <details>
                <summary className={s.check} data-track="draft.removed">
                  Vedi le sedute che vengono tolte
                </summary>
                <ul className={s.problems}>
                  {review.impact.removed.map((x, i) => (
                    <li key={x.id ?? i}>
                      {capitalize(formatShortDate(x.date))}: {x.title}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {review.warnings.length > 0 && (
              <>
                <div className="t-lbl" style={{ marginTop: 14 }}>
                  Avvisi
                </div>
                <ul className={s.problems}>
                  {review.warnings.map((w, i) => (
                    <li key={i}>{issueText(w)}</li>
                  ))}
                </ul>
              </>
            )}
            {missing.length > 0 && (
              <>
                <div className="t-lbl" style={{ marginTop: 14 }}>
                  Quello che non posso controllare
                </div>
                <ul className={s.problems}>
                  {missing.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              </>
            )}
            {notes.length > 0 && (
              <>
                <div className="t-lbl" style={{ marginTop: 14 }}>
                  Da sapere
                </div>
                <ul className={s.problems}>
                  {notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </>
            )}
            {tick && (
              <label className={s.check}>
                <input type="checkbox" checked={acknowledged} onChange={(e) => onAcknowledge(e.target.checked)} data-track="draft.acknowledge" />
                <span>Ho letto, attivo comunque</span>
              </label>
            )}
          </div>
        </Card>
      )}

      {[...weeks.entries()].map(([monday, list]) => (
        <div key={monday} className={s.pad}>
          <Lbl>Settimana del {dayMonth(monday)}</Lbl>
          <ul className={s.sessions}>
            {list.map((x, i) => (
              <SessionItem key={x.id ?? `${x.date}-${i}`} session={x} />
            ))}
          </ul>
        </div>
      ))}

      <ErrorNotice advice={error} className={s.alert} />
      {/* Never a silent dead end: without a check there is no «Attiva», so say why. */}
      {!review && !checking && !error && (
        <p className={s.alert} role="alert">
          Non ho completato il controllo del calendario.
        </p>
      )}
      <div className="ui-cta">
        {!review && !checking ? (
          <Button icon="sync" onClick={onCheck} data-track="draft.check">
            Riprova il controllo
          </Button>
        ) : (
          <Button
            onClick={onActivate}
            busy={activating}
            busyLabel="Attivo…"
            disabled={!eligible}
            disabledReason={checking ? "in_caricamento" : conflicts.length ? "conflitti" : tick && !acknowledged ? "conferma_mancante" : "bozza_vuota"}
            data-track="draft.activate"
          >
            Attiva nel calendario
          </Button>
        )}
        {tick && !acknowledged && conflicts.length === 0 && <p className={s.tiny}>Spunta «Ho letto» qui sopra per attivare.</p>}
        <Button variant="secondary" href={editHref} data-track="draft.edit">
          Modifica le sedute
        </Button>
        <Button variant="ghost" onClick={onDelete} data-track="draft.delete">
          Elimina la bozza
        </Button>
      </div>
      {children}
    </div>
  );
}

/** After the commit: the calendar first, the watch as a separate step. */
function Activated({ count, first, showRecovery }: { count: number; first: TrainingSession | null; showRecovery: boolean }) {
  const garmin = useGarminStatus();
  const connected = !!garmin.data?.connected;
  const firstDate = first?.date ?? null;
  const today = useTodayKey();
  const when = !first || first.date < today ? null : first.date === today ? "oggi" : first.date === shiftDateKey(today, 1) ? "domani" : formatShortDate(first.date);
  return (
    <div className={s.screen}>
      <div className={s.center} role="status">
        <RunnerAnim kind="celebrate" width={132} ground={false} />
        <h1 className={s.title}>È nel calendario</h1>
        <p className={s.muted}>{count === 1 ? "La seduta è salvata" : `${count} sedute salvate`} nel tuo account.</p>
        {first && when && <p className={s.muted}>{count === 1 ? `È per ${when}: ${first.title}.` : `Si parte ${when} con ${first.title}.`}</p>}
      </div>
      <div className="ui-cta">
        <Button href={firstDate ? `/week?date=${firstDate}` : "/week"} data-track="draft.open-calendar">
          Vai al calendario
        </Button>
        <Button variant="secondary" icon="watch" href={connected ? "/watch-sync" : "/connect-garmin"} data-track="draft.watch">
          {connected ? "Controlla l'invio all'orologio" : "Collega l'orologio (facoltativo)"}
        </Button>
      </div>
      {connected && <p className={s.note}>L&apos;invio delle prossime sedute parte da solo. Poi sincronizza l&apos;orologio.</p>}
      {showRecovery && <LegacyPlanRecovery />}
    </div>
  );
}

/** `/week/programs/drafts/[id]`: waiting, failure, or the preview. */
export function DraftPreview({ id }: { id: string }) {
  const router = useRouter();
  const { fromOnboarding, search } = useAddEntry();
  const back = fromOnboarding ? "/onboarding" : "/week/programs";
  const query = useProgramDraft(id);
  const validate = useDraftMutation("validate");
  const generate = useDraftMutation("generate");
  const activate = useActivateDraft();
  const remove = useDeleteProgramDraft();
  const plans = usePlanListQuery();
  const credits = useCredits();
  const [ackToken, setAckToken] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ count: number } | null>(null);
  const [error, setError] = useState<ErrorAdvice | string | null>(null);
  const [notice, setNotice] = useState<DraftNotice | null>(null);
  const [ask, setAsk] = useState<"generate" | "activate" | "delete" | null>(null);
  const checked = useRef<string | null>(null);
  const draft = query.data;

  // The credit is reserved while generating and settled, or returned, when it ends: read
  // the count again then, or «Riprova» would still show it as spent.
  const client = useQueryClient();
  const status = draft?.status;
  useEffect(() => {
    if (status && status !== "generating") void client.invalidateQueries({ queryKey: ["credits"] });
  }, [status, client]);

  const { mutateAsync: runValidate } = validate;
  const { refetch } = query;
  const check = useCallback(
    async (current: ProgramDraft) => {
      setError(null);
      try {
        await runValidate({ id: current.id, body: { expected_revision: current.revision } });
      } catch (e) {
        setError(describeError(e, "Non riesco a controllare la bozza. Riprova."));
        if (e instanceof ApiError && e.status === 409) await refetch();
      }
    },
    [runValidate, refetch]
  );

  // Every visit checks the draft afresh: the calendar may have changed since last time.
  useEffect(() => {
    if (!draft || (draft.status !== "draft" && draft.status !== "ready") || !draft.sessions?.length) return;
    if (checked.current === draft.id) return;
    checked.current = draft.id;
    void Promise.resolve().then(() => check(draft));
  }, [draft, check]);

  if (query.isPending) {
    return (
      <div style={{ padding: 16, display: "grid", gap: 12 }} aria-busy="true">
        <Skeleton height={44} />
        <Skeleton height={140} radius={26} />
        <Skeleton height={160} radius={26} />
      </div>
    );
  }
  if (!draft) {
    return (
      <>
        <ScreenHeader title="Bozza" back={back} />
        <ErrorState
          title="Non trovo la bozza"
          body="Controlla la connessione. Se l'hai eliminata, le altre sono in Programmi."
          actions={
            <>
              <Button icon="sync" onClick={() => void query.refetch()} busy={query.isFetching} data-track="draft.retry-read">
                Riprova
              </Button>
              <Button variant="ghost" href="/week/programs" data-track="draft.programs">
                Programmi
              </Button>
            </>
          }
        />
      </>
    );
  }

  const ordered = [...(draft.sessions ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  if (receipt || draft.status === "active") {
    const today = currentDayKey();
    return <Activated count={receipt?.count ?? ordered.length} first={ordered.find((x) => x.date >= today) ?? ordered[0] ?? null} showRecovery={draft.channel === "yaml" || !!draft.original_yaml} />;
  }
  if (draft.status === "generating") return <GenerationStage step={1} done={false} onLeave={() => router.push("/week/programs")} />;

  const editHref = `/week/programs/drafts/${draft.id}/modifica${search}`;
  const failure = draftFailure(draft);
  const credit = aiCredit(credits.data, draft.kind === "session" ? "session" : "program");

  async function regenerate() {
    if (generate.isPending || !draft) return;
    setError(null);
    checked.current = null;
    try {
      await generate.mutateAsync({ id: draft.id, body: { expected_revision: draft.revision } });
    } catch (e) {
      setError(isQuotaError(e) ? "Crediti AI finiti. Puoi usare un altro modo." : describeError(e, "La generazione non è partita. Riprova tra poco."));
    }
    setAsk(null);
  }

  async function erase() {
    if (remove.isPending || !draft) return;
    try {
      await remove.mutateAsync(draft.id);
      router.replace(back);
    } catch {
      setAsk(null);
      setError("Non sono riuscito a eliminarla. Riprova.");
    }
  }

  const review = draft.status === "ready" && !validate.isPending && !validate.isError ? (draft.validation ?? null) : null;

  async function commit() {
    if (activate.isPending || !draft || !review) return;
    setError(null);
    setNotice(null);
    try {
      const result = await activate.mutateAsync({ id: draft.id, revision: draft.revision, token: review.token, acknowledge: ackToken === review.token || confirmationsOf(review).some((c) => c.code === "replacement") });
      hapticConfirm();
      useOnboarding.getState().remember({ finished: true });
      setAsk(null);
      setReceipt({ count: result.sessions_count });
    } catch (e) {
      setAsk(null);
      if (e instanceof ApiError && (e.status === 409 || e.status === 422)) {
        setAckToken(null);
        const changes = e.code === "review_changed" ? e.details : [];
        setNotice({
          text: changes.length ? "Dopo il controllo è cambiato questo. Ho ricontrollato: rileggi e conferma di nuovo." : "Qualcosa è cambiato. Ho ricontrollato: rileggi e conferma di nuovo.",
          changes,
        });
        const fresh = (await query.refetch()).data;
        if (fresh && (fresh.status === "draft" || fresh.status === "ready")) await check(fresh);
        return;
      }
      setError(describeError(e, "Non sono riuscito ad attivarla. Riprova."));
    }
  }

  const sheets = (
    <>
      <Sheet open={ask === "activate"} onClose={() => setAsk(null)} title="Confermi la modifica?" track="draft-activate">
        <div className={s.col8}>
          <p className={s.tiny}>Vengono tolte {review?.impact.removed.length ?? 0} sedute dal calendario e aggiunte {review?.impact.added.length ?? 0}. Quelle già fatte restano.</p>
          <Button onClick={() => void commit()} busy={activate.isPending} busyLabel="Attivo…" data-track="draft.activate-confirm">
            Conferma e attiva
          </Button>
          <Button variant="ghost" onClick={() => setAsk(null)} data-track="draft.activate-cancel">
            Annulla
          </Button>
        </div>
      </Sheet>
      <Sheet open={ask === "generate"} onClose={() => setAsk(null)} title="Genero la proposta?" track="draft-generate">
        <div className={s.col8}>
          <p className={s.tiny}>{credit ? creditSentence(credit) : "La generazione usa 1 credito AI."} Se non riesce, il credito non viene scalato.</p>
          <Button onClick={() => void regenerate()} busy={generate.isPending} busyLabel="Avvio…" disabled={credit?.left === 0} disabledReason="credito_finito" data-track="draft.generate-confirm">
            {credit?.left === null ? "Genera" : "Usa 1 credito e genera"}
          </Button>
          <Button variant="ghost" onClick={() => setAsk(null)} data-track="draft.generate-cancel">
            Non ora
          </Button>
        </div>
      </Sheet>
      <Sheet open={ask === "delete"} onClose={() => setAsk(null)} title="Eliminare la bozza?" track="draft-delete">
        <div className={s.col8}>
          <p className={s.tiny}>La bozza «{draft.name}» viene eliminata. Il calendario non cambia.</p>
          <Button onClick={() => void erase()} busy={remove.isPending} busyLabel="Elimino…" data-track="draft.delete-confirm">
            Elimina la bozza
          </Button>
          <Button variant="ghost" onClick={() => setAsk(null)} data-track="draft.delete-cancel">
            Tienila
          </Button>
        </div>
      </Sheet>
    </>
  );

  if (draft.status === "failed" && draft.source === "import") {
    const problems = describeYamlProblems(failure?.details ?? [], draft.original_yaml ?? "");
    return (
      <div className={s.screen}>
        <ScreenHeader title={draft.name} sub="Bozza da correggere" back={back} />
        <Card variant="warn">
          <div className={s.b15} role="alert">
            {failure?.message ?? "Il file va corretto"}
          </div>
          <ul className={s.problems}>
            {problems.map((p, i) => (
              <li key={i}>
                {p.line && !p.text.includes("alla riga") ? <b>Riga {p.line}. </b> : null}
                {p.text}
              </li>
            ))}
          </ul>
        </Card>
        <ErrorNotice advice={error} className={s.alert} />
        <div className="ui-cta">
          <Button href={editHref} data-track="draft.fix">
            Correggi il file
          </Button>
          <Button variant="ghost" onClick={() => setAsk("delete")} data-track="draft.delete">
            Elimina la bozza
          </Button>
        </div>
        {sheets}
      </div>
    );
  }

  if (draft.source === "ai" && (draft.status === "failed" || !draft.sessions?.length)) {
    const failed = draft.status === "failed";
    return (
      <div className={s.screen}>
        <ScreenHeader title={draft.name} sub="Bozza" back={back} />
        {failed ? (
          <Card variant="warn">
            <div className={s.b15} role="alert">
              La proposta non è pronta
            </div>
            <p className={s.tiny}>{(failure?.message ?? "Qualcosa è andato storto").replace(/[.\s]*$/, ".")} La richiesta è salvata e il credito non è stato usato.</p>
          </Card>
        ) : (
          <Card>
            <p className={s.tiny}>La richiesta è salvata, la proposta non è ancora stata generata.</p>
          </Card>
        )}
        {typeof draft.inputs.user_prompt === "string" && (
          <Card variant="flat">
            <div style={{ padding: "12px 0" }}>
              <div className="t-lbl">La tua richiesta</div>
              <p className={s.tiny}>{draft.inputs.user_prompt}</p>
            </div>
          </Card>
        )}
        <ErrorNotice advice={error} className={s.alert} />
        <div className="ui-cta">
          <Button icon="sync" onClick={() => setAsk("generate")} data-track="draft.generate">
            {failed ? "Riprova" : "Genera"}
          </Button>
          <Button variant="secondary" href={`/week/programs/new${search}`} data-track="draft.other-way">
            Scegli un altro modo
          </Button>
          <Button variant="ghost" onClick={() => setAsk("delete")} data-track="draft.delete">
            Elimina la bozza
          </Button>
        </div>
        {sheets}
      </div>
    );
  }

  return (
    <DraftPreviewView
      draft={draft}
      back={back}
      targetName={plans.data?.plans.find((p) => p.id === draft.target_plan_id)?.name ?? null}
      checking={validate.isPending}
      review={review}
      acknowledged={!!review && ackToken === review.token}
      onAcknowledge={(value) => setAckToken(value && review ? review.token : null)}
      error={error}
      notice={notice}
      activating={activate.isPending}
      editHref={editHref}
      onCheck={() => void check(draft)}
      onActivate={() => (review && (draft.mode === "replace" || review.impact.removed.length > 0) ? setAsk("activate") : void commit())}
      onDelete={() => setAsk("delete")}
    >
      {sheets}
    </DraftPreviewView>
  );
}
