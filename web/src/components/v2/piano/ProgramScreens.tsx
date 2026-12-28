"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button, Card, ChipGroup, EmptyState, Row, RowGroup, ScreenHeader, Segmented, Sheet, Skeleton } from "@/components/v2";
import { formatFullDate, formatShortDate } from "@/lib/format";
import type { YamlProblem } from "@/lib/planYaml";
import type { ErrorAdvice } from "@/lib/errorText";
import { ErrorNotice } from "@/components/ErrorNotice";
import { effectiveTitle, sessionDurationMinutes } from "@/lib/sessionVisuals";
import { AddChoices } from "./AddChoices";
import type { ZoneBoundary } from "@/lib/types";
import { Lbl, Relief, Ring } from "./bits";
import { buildSingle, durationsFor, singleNote, SINGLE_KINDS, type SingleKind } from "./singleSession";
import { sessionSegments, sportLabel } from "./sessionInfo";
import { useDisplayUnits } from "@/lib/settings";
import type { TrainingSession } from "@/lib/types";
import s from "./piano.module.css";

// ---- programmi ----------------------------------------------------------------------------

export interface ActiveProgram {
  id: string;
  name: string;
  sub: string;
  pct: number | null;
}
export interface DraftRow {
  id: string;
  name: string;
  sub: string;
  status: string;
}
export interface ProgramsViewProps {
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  active: ActiveProgram[];
  inactive: ActiveProgram[];
  drafts: DraftRow[];
  onOpen: (id: string) => void;
  sheet?: ReactNode;
}

/** `programmi`: the active program(s), drafts, then "Aggiungi allenamento". */
export function ProgramsView({ loading, error, onRetry, active, inactive, drafts, onOpen, sheet }: ProgramsViewProps) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="Programmi" back="/week" />
      {loading ? (
        <div className={s.pad} style={{ display: "grid", gap: 12, marginTop: 12 }} aria-busy="true">
          <Skeleton height={84} radius={26} />
          <Skeleton height={120} radius={26} />
        </div>
      ) : error ? (
        <>
          <p className={s.alert} role="alert">
            {error}
          </p>
          {onRetry && (
            <div className="ui-cta">
              <Button variant="secondary" icon="sync" onClick={onRetry} data-track="programs.retry">
                Riprova
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          {active.length === 0 && drafts.length === 0 && inactive.length === 0 && (
            <EmptyState art="calendario" title="Nessun programma" body="Chiedilo all'AI, carica un file, usa il tuo assistente o scrivilo a mano." />
          )}
          {active.map((p) => (
            <Card key={p.id} onClick={() => onOpen(p.id)} data-track="programs.active" aria-label={`${p.name}, programma attivo. Apri le azioni`}>
              <div className={s.split}>
                <div style={{ minWidth: 0 }}>
                  <div className="t-lbl">Attivo</div>
                  <div className={s.b15}>{p.name}</div>
                  <div className={s.tiny}>{p.sub}</div>
                </div>
                {p.pct != null && <Ring pct={p.pct} size={48} stroke={5} label={`${p.pct}% del programma`} />}
              </div>
            </Card>
          ))}
          {drafts.length > 0 && (
            <RowGroup label="Bozze">
              {drafts.map((d) => (
                <Row key={d.id} label={d.name} sub={d.sub} value={d.status} href={`/week/programs/drafts/${d.id}`} data-track="programs.draft" />
              ))}
            </RowGroup>
          )}
          {inactive.length > 0 && (
            <RowGroup label="In pausa">
              {inactive.map((p) => (
                <Row key={p.id} label={p.name} sub={p.sub} onClick={() => onOpen(p.id)} data-track="programs.inactive" />
              ))}
            </RowGroup>
          )}
          <div className="ui-cta">
            <Button href="/week/programs/new" icon="plus" data-track="programs.new">
              Aggiungi allenamento
            </Button>
          </div>
          <RowGroup label="Altro">
            <Row icon="flag" label="Obiettivi" sub="Gare e traguardi dei programmi" href="/week/goals" data-track="programs.goals" />
            <Row icon="watch" label="Sull'orologio" sub="Quali sedute sono già sul calendario" href="/watch-sync" data-track="programs.watch" />
          </RowGroup>
        </>
      )}
      {sheet}
    </div>
  );
}

export interface ProgramSheetProps {
  program: (ActiveProgram & { isActive: boolean }) | null;
  sessions?: TrainingSession[];
  sessionsLoading?: boolean;
  sessionsError?: boolean;
  onRetrySessions?: () => void;
  onClose: () => void;
  busy: boolean;
  error: string | null;
  confirmDelete: boolean;
  onToggle: () => void;
  /** What the check could not verify or wants said, before turning a program back on. */
  activationReview?: { missing: string[]; warnings: string[] } | null;
  onConfirmActivation?: () => void;
  onCancelActivation?: () => void;
  onAskDelete: () => void;
  onDelete: () => void;
}

export function ProgramSheet({ program, sessions = [], sessionsLoading, sessionsError, onRetrySessions, onClose, busy, error, confirmDelete, onToggle, activationReview, onConfirmActivation, onCancelActivation, onAskDelete, onDelete }: ProgramSheetProps) {
  return (
    <Sheet open={!!program} onClose={onClose} title={program?.name ?? "Programma"} track="program-sheet">
      {program && (
        <div className={s.col8}>
          <p className={s.tiny} style={{ marginTop: 0 }}>
            {program.isActive ? "Attivo" : "In pausa"} · {program.sub}
          </p>
          {error && (
            <p className={s.alert} role="alert" style={{ margin: "4px 0" }}>
              {error}
            </p>
          )}
          {activationReview ? (
            <section aria-label="Prima di attivare">
              {activationReview.warnings.length > 0 && (
                <>
                  <h3 className="t-lbl">Avvisi</h3>
                  <ul className={s.problems}>
                    {activationReview.warnings.map((text, i) => (
                      <li key={i}>{text}</li>
                    ))}
                  </ul>
                </>
              )}
              {activationReview.missing.length > 0 && (
                <>
                  <h3 className="t-lbl">Quello che non posso controllare</h3>
                  <ul className={s.problems}>
                    {activationReview.missing.map((text, i) => (
                      <li key={i}>{text}</li>
                    ))}
                  </ul>
                </>
              )}
              <div className={s.col8}>
                <Button onClick={onConfirmActivation} busy={busy} data-track="program-sheet.activate-confirm">
                  Attiva comunque
                </Button>
                <Button variant="ghost" onClick={onCancelActivation} data-track="program-sheet.activate-cancel">
                  Non ora
                </Button>
              </div>
            </section>
          ) : (
            <Button variant="secondary" onClick={onToggle} busy={busy} data-track="program-sheet.toggle">
              {program.isActive ? "Metti in pausa" : "Riattiva"}
            </Button>
          )}
          {!program.isActive && (
            <section aria-label="Sedute del programma">
              <h3 className="t-lbl">Sedute del programma</h3>
              {sessionsLoading ? <Skeleton height={52} /> : sessionsError && !sessions.length ? (
                <>
                  <p role="alert">Non riesco a caricare le sedute.</p>
                  <Button variant="ghost" onClick={onRetrySessions}>Riprova</Button>
                </>
              ) : sessions.length ? sessions.map((session, index) => (
                <Row key={session.id ?? index} label={effectiveTitle(session)} sub={`${formatFullDate(session.date)} · ${sportLabel(session.sport)}`} />
              )) : <p className={s.tiny}>Nessuna seduta nel programma.</p>}
            </section>
          )}
          {confirmDelete ? (
            <>
              <p className={s.tiny} role="alert">
                Elimino il programma e le sue sedute future dal calendario. Le corse già fatte restano.
              </p>
              <Button onClick={onDelete} busy={busy} data-track="program-sheet.delete-confirm">
                Elimina il programma
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={onAskDelete} data-track="program-sheet.delete">
              Elimina
            </Button>
          )}
        </div>
      )}
    </Sheet>
  );
}

// ---- aggiungi allenamento -----------------------------------------------------------------

export interface PlanCredit {
  left: number;
  limit: number;
  /** "a dicembre" or "torna il 1° gennaio". */
  when: string;
  /** "Torna disponibile il 1° gennaio" when spent. */
  exhaustedLabel: string | null;
}

/** The single "add" screen of Piano: the four ways, plus what is left on this device. */
export function NewProgramView({ search = "", recovery }: { search?: string; recovery?: ReactNode }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="Aggiungi allenamento" back="/week" />
      <div className={s.pad}>
        <h2 className={s.title}>Da dove partiamo?</h2>
        <p className={s.muted}>Una seduta o un programma intero. Non serve collegare l&apos;orologio.</p>
      </div>
      <AddChoices search={search} />
      {recovery}
      <RowGroup label="Altro">
        <Row icon="flag" label="I tuoi programmi e le bozze" href="/week/programs" data-track="add.programs" />
      </RowGroup>
    </div>
  );
}

// ---- file YAML ----------------------------------------------------------------------------

export interface ImportViewProps {
  back: string;
  file: { name: string; yaml: string } | null;
  parsing: boolean;
  saving: boolean;
  /** Sessions read from the file; null until it has been read without errors. */
  sessions: TrainingSession[] | null;
  /** What to fix, with the line when known. */
  problems: YamlProblem[];
  error: ErrorAdvice | string | null;
  /** Where the sessions go (new, merge, replace), once there are programs to choose from. */
  destination?: ReactNode;
  onFile: (file: File) => void;
  onText: (yaml: string) => void;
  onSample: () => void;
  onCreate: () => void;
}

const SHOWN_SESSIONS = 40;

/** A file (picked, dropped or pasted) becomes a preview and then a draft to check. */
export function ImportView({ back, file, parsing, saving, sessions, problems, error, destination, onFile, onText, onSample, onCreate }: ImportViewProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  // null: the text box is closed. Editing starts from the file on screen.
  const [text, setText] = useState<string | null>(null);
  const read = !!sessions?.length && problems.length === 0;
  return (
    <div className={s.screen}>
      <ScreenHeader title="File YAML" back={back} />
      <div className={s.pad}>
        <h2 className={s.title}>Il tuo file</h2>
        <p className={s.muted}>Diventa una bozza: nel calendario non cambia nulla finché non la attivi.</p>
      </div>
      <input
        ref={input}
        type="file"
        accept=".yaml,.yml,text/yaml,application/x-yaml"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            setText(null);
            onFile(f);
          }
          e.target.value = "";
        }}
      />
      <div
        className={s.drop}
        data-over={over || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) {
            setText(null);
            onFile(f);
          }
        }}
      >
        <div className={s.b15} style={{ justifyContent: "center" }} role="status">
          {parsing ? "Leggo il file…" : file ? file.name : "Trascina qui il file, oppure"}
        </div>
        <Button variant={file ? "secondary" : "primary"} icon="file" onClick={() => input.current?.click()} data-track="import.pick">
          {file ? "Scegli un altro file" : "Scegli il file"}
        </Button>
        <Button variant="ghost" onClick={() => setText(text === null ? (file?.yaml ?? "") : null)} aria-expanded={text !== null} data-track="import.paste">
          {text !== null ? "Chiudi il testo" : file ? "Correggi il testo" : "Incolla il testo"}
        </Button>
        <Button variant="ghost" icon="download" onClick={onSample} data-track="import.sample">
          Scarica un esempio
        </Button>
      </div>
      {text !== null && (
        <div className={s.pad}>
          <div className="ui-fld">
            <label className="ui-fld-label" htmlFor="import-text">
              Testo YAML
            </label>
            <textarea id="import-text" rows={12} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={text} onChange={(e) => setText(e.target.value)} data-track="import.text" />
          </div>
          <div className={s.mtS}>
            <Button variant="secondary" busy={parsing} busyLabel="Controllo…" disabled={!text.trim()} disabledReason="testo_vuoto" onClick={() => onText(text)} data-track="import.check">
              Controlla il testo
            </Button>
          </div>
        </div>
      )}
      {problems.length > 0 && (
        <Card variant="warn">
          <div className={s.b15} role="alert">
            {problems.length === 1 ? "Una cosa da correggere" : `${problems.length} cose da correggere`}
          </div>
          <ul className={s.problems}>
            {problems.slice(0, 20).map((p, i) => (
              <li key={i}>
                {p.line && !p.text.includes("alla riga") ? <b>Riga {p.line}. </b> : null}
                {p.text}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {read && (
        <Card variant="flat" aria-label="Anteprima delle sedute">
          <div style={{ padding: "12px 0 4px" }} className="t-lbl" role="status">
            {sessions.length === 1 ? "1 seduta trovata" : `${sessions.length} sedute trovate`}
          </div>
          {[...sessions]
            .sort((a, b) => a.date.localeCompare(b.date))
            .slice(0, SHOWN_SESSIONS)
            .map((x, i) => {
              const minutes = Math.round(sessionDurationMinutes(x));
              return <Row key={`${x.date}-${i}`} label={x.title} sub={`${formatShortDate(x.date)} · ${sportLabel(x.sport)}${x.steps.length && minutes > 0 ? ` · ${minutes}′` : ""}`} />;
            })}
          {sessions.length > SHOWN_SESSIONS && <p className={s.tiny}>E altre {sessions.length - SHOWN_SESSIONS}: le vedi tutte nella bozza.</p>}
        </Card>
      )}
      {read && destination}
      <ErrorNotice advice={error} className={s.alert} />
      {file && (
        <div className="ui-cta">
          <Button onClick={onCreate} busy={saving} busyLabel="Creo la bozza…" disabled={parsing || !read} disabledReason={parsing ? "in_caricamento" : "file_non_valido"} data-track="import.create">
            Crea la bozza
          </Button>
        </div>
      )}
    </div>
  );
}

// ---- singolo ------------------------------------------------------------------------------

export interface SingleViewProps {
  whenOptions: { value: string; label: string }[];
  zones: ZoneBoundary[] | null;
  saving: boolean;
  error: string | null;
  confirmation?: { run: string; why: string } | null;
  onSend: (session: TrainingSession) => void;
}

/** `singolo`: a ready-made session — type, length, day — saved to the calendar. */
export function SingleView({ whenOptions, zones, saving, error, confirmation, onSend }: SingleViewProps) {
  const [kind, setKind] = useState<SingleKind>("lento");
  const [minutes, setMinutes] = useState(45);
  const [when, setWhen] = useState(whenOptions[1]?.value ?? whenOptions[0]?.value);
  const options = durationsFor(kind);
  const dur = options.includes(minutes) ? minutes : options[1];
  const session = buildSingle(kind, dur, when, zones);
  const pendingConfirmation = confirmation?.run === JSON.stringify(session) ? confirmation : null;
  const units = useDisplayUnits();
  return (
    <div className={s.screen}>
      <ScreenHeader title="Allenamento singolo" back="/week/programs/new" />
      <div className={s.pad}>
        <h2 className={s.title}>Che seduta?</h2>
        <div className={s.mt}>
          <ChipGroup label="Tipo di seduta" options={SINGLE_KINDS} value={kind} onChange={setKind} track="single.kind" />
        </div>
        <Lbl>Durata</Lbl>
        <Segmented label="Durata" options={options.map((m) => ({ value: String(m), label: m >= 120 ? "2 h" : `${m}′` }))} value={String(dur)} onChange={(v) => setMinutes(Number(v))} track="single.minutes" />
        <Lbl>Quando</Lbl>
        <ChipGroup label="Quando" options={whenOptions} value={when} onChange={setWhen} track="single.when" />
      </div>
      <Card variant="flat">
        <div style={{ padding: "12px 0" }}>
          <div className="t-lbl">Anteprima</div>
          <div className={s.mtS}>
            <Relief segments={sessionSegments(session, units)} height={70} />
          </div>
          <p className={s.tiny}>{singleNote(kind, dur, zones, units)}</p>
        </div>
      </Card>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      {pendingConfirmation && (
        <p className={s.note} role="status">Conferma i limiti della verifica. {pendingConfirmation.why}</p>
      )}
      <div className="ui-cta">
        <Button icon="check" onClick={() => onSend(session)} busy={saving} busyLabel="Salvo…" data-track="single.send">
          {pendingConfirmation ? "Salva comunque" : "Salva nel calendario"}
        </Button>
        <Button variant="ghost" href="/week/new/libera" data-track="single.free">
          La scrivo io, fase per fase
        </Button>
      </div>
    </div>
  );
}
