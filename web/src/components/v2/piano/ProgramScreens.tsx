"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button, Card, ChipGroup, EmptyState, LineArt, Row, RowGroup, ScreenHeader, Segmented, Sheet, Skeleton } from "@/components/v2";
import type { ZoneBoundary } from "@/lib/types";
import { Lbl, OptionLink, Quota, Relief, Ring } from "./bits";
import { buildSingle, durationsFor, singleNote, SINGLE_KINDS, type SingleKind } from "./singleSession";
import { sessionSegments } from "./sessionInfo";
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

/** `programmi`: the active program(s), drafts, then "Nuovo programma". */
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
            <EmptyState art="calendario" title="Nessun programma" body="Creane uno su misura, importa il file del tuo allenatore o aggiungi una seduta singola." />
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
            <RowGroup label="Non attivi">
              {inactive.map((p) => (
                <Row key={p.id} label={p.name} sub={p.sub} onClick={() => onOpen(p.id)} data-track="programs.inactive" />
              ))}
            </RowGroup>
          )}
          <div className="ui-cta">
            <Button href="/week/programs/new" icon="plus" data-track="programs.new">
              Nuovo programma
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
  onClose: () => void;
  busy: boolean;
  error: string | null;
  confirmDelete: boolean;
  onToggle: () => void;
  onAskDelete: () => void;
  onDelete: () => void;
}

export function ProgramSheet({ program, onClose, busy, error, confirmDelete, onToggle, onAskDelete, onDelete }: ProgramSheetProps) {
  return (
    <Sheet open={!!program} onClose={onClose} title={program?.name ?? "Programma"} track="program-sheet">
      {program && (
        <div className={s.col8}>
          <p className={s.tiny} style={{ marginTop: 0 }}>
            {program.sub}
          </p>
          {error && (
            <p className={s.alert} role="alert" style={{ margin: "4px 0" }}>
              {error}
            </p>
          )}
          <Button variant="secondary" onClick={onToggle} busy={busy} data-track="program-sheet.toggle">
            {program.isActive ? "Metti in pausa" : "Attiva"}
          </Button>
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

// ---- nuovo / nuovo_finito ----------------------------------------------------------------

export interface PlanCredit {
  left: number;
  limit: number;
  /** "a dicembre" or "torna il 1° gennaio". */
  when: string;
  /** "Torna disponibile il 1° gennaio" when spent. */
  exhaustedLabel: string | null;
}

/** `nuovo` / `nuovo_finito`: four roads, never a chat. The custom plan spends one credit. */
export function NewProgramView({ credit }: { credit: PlanCredit | null }) {
  const spent = !!credit?.exhaustedLabel;
  return (
    <div className={s.screen}>
      <ScreenHeader title="Nuovo programma" back="/week/programs" />
      <div className={s.pad}>
        <h2 className={s.title}>Da dove partiamo?</h2>
      </div>
      <div className={`${s.pad} ${s.col8} ${s.mt}`}>
        <OptionLink
          icon="spark"
          title="Piano su misura"
          ai
          sub={spent ? credit!.exhaustedLabel! : "4 domande, poi lo costruisco io"}
          href="/week/programs/new/su-misura"
          disabled={spent}
          disabledReason="credito_finito"
          track="program-new.ai"
        />
        <OptionLink icon="file" title="Importa un file" sub="Il file YAML del tuo allenatore" href="/week/programs/new/importa" track="program-new.import" />
        <OptionLink icon="edit" title="Programma libero" sub="Lo componi tu, seduta per seduta" href="/week/new/libera" track="program-new.free" />
        <OptionLink icon="bolt" title="Allenamento singolo" sub="Una seduta e basta" href="/week/new" track="program-new.single" />
      </div>
      <div className={`${s.pad} ${s.mt}`}>
        {credit ? <Quota left={credit.left} limit={credit.limit} what="piano su misura" when={credit.when} /> : <Skeleton height={46} radius={18} />}
      </div>
    </div>
  );
}

// ---- importa ------------------------------------------------------------------------------

export interface ImportViewProps {
  file: { name: string; summary: string } | null;
  parsing: boolean;
  saving: boolean;
  error: string | null;
  onFile: (file: File) => void;
  onCreate: () => void;
}

/** `importa`: the coach's file becomes a draft to check, nothing reaches the watch first. */
export function ImportView({ file, parsing, saving, error, onFile, onCreate }: ImportViewProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={s.screen}>
      <ScreenHeader title="Importa" back="/week/programs/new" />
      <div className={s.pad}>
        <div className={s.artSlot}>
          <LineArt name="import" size={110} />
        </div>
        <h2 className={s.title}>Il file del tuo allenatore</h2>
        <p className={s.muted}>Un file YAML. Lo trasformo in una bozza: niente finisce sull&apos;orologio prima che tu la controlli.</p>
      </div>
      <input
        ref={input}
        type="file"
        accept=".yaml,.yml,text/yaml,application/x-yaml"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
      {file && (
        <Card variant="flat">
          <Row icon="file" label={file.name} sub={parsing ? "Lo leggo…" : file.summary} chevron={false} />
        </Card>
      )}
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      <div className="ui-cta">
        {file ? (
          <>
            <Button onClick={onCreate} busy={saving} busyLabel="Creo la bozza…" disabled={parsing || !!error} disabledReason={parsing ? "in_caricamento" : "file_non_valido"} data-track="import.create">
              Crea la bozza
            </Button>
            <Button variant="ghost" onClick={() => input.current?.click()} data-track="import.other-file">
              Scegli un altro file
            </Button>
          </>
        ) : (
          <Button icon="file" onClick={() => input.current?.click()} data-track="import.pick">
            Scegli il file
          </Button>
        )}
      </div>
    </div>
  );
}

// ---- singolo ------------------------------------------------------------------------------

export interface SingleViewProps {
  whenOptions: { value: string; label: string }[];
  zones: ZoneBoundary[] | null;
  saving: boolean;
  error: string | null;
  onSend: (session: TrainingSession) => void;
}

/** `singolo`: one session outside the program — type, length, day — then to the watch. */
export function SingleView({ whenOptions, zones, saving, error, onSend }: SingleViewProps) {
  const [kind, setKind] = useState<SingleKind>("lento");
  const [minutes, setMinutes] = useState(45);
  const [when, setWhen] = useState(whenOptions[1]?.value ?? whenOptions[0]?.value);
  const options = durationsFor(kind);
  const dur = options.includes(minutes) ? minutes : options[1];
  const session = buildSingle(kind, dur, when, zones);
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
            <Relief segments={sessionSegments(session)} height={70} />
          </div>
          <p className={s.tiny}>{singleNote(kind, dur, zones)}</p>
        </div>
      </Card>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      <div className="ui-cta">
        <Button icon="watch" onClick={() => onSend(session)} busy={saving} busyLabel="Mando…" data-track="single.send">
          Manda all&apos;orologio
        </Button>
      </div>
    </div>
  );
}
