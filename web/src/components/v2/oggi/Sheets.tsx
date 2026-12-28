"use client";

import { useState } from "react";
import { Button, Chip, ChipGroup, Fiato, FiatoCheckin, LineArt, Row, Sheet, type Effort } from "..";
import { confirm as hapticConfirm } from "@/lib/haptics";
import type { CheckIn, CheckInBody, PainArea } from "@/lib/types";
import type { DisplayUnits } from "@/lib/settings";
import { distanceFor, EFFORTS, PAIN_AREAS, primeMinutes, type SessionPhase } from "./model";
import type { FoodRowVM, WatchState } from "./viewModel";
import s from "./oggi.module.css";

/* ------------------------------------------------------------------ fasi */

export function PhasesSheet({ open, onClose, title, minutes, km, sport = "running", units, description, phases }: { open: boolean; onClose: () => void; title: string; minutes: number; km: number; sport?: string; units?: DisplayUnits; description: string | null; phases: readonly SessionPhase[] }) {
  const distance = distanceFor(sport, km, units);
  const summary = [minutes > 0 ? primeMinutes(minutes) : null, km > 0 ? `${distance.value} ${distance.unit}` : null].filter(Boolean).join(", ");
  return (
    <Sheet open={open} onClose={onClose} title={title} track="fasi" footer={<Button variant="secondary" onClick={onClose} data-track="fasi.close">Chiudi</Button>}>
      <p className={s.sheetLead}>
        {summary}
        {summary && "."} {description}
      </p>
      <div>
        {phases.map((p, i) => (
          <Row
            key={i}
            label={p.label}
            sub={[primeMinutes(p.minutes), p.note].filter(Boolean).join(", ")}
            value={<span className={`t-num ${s.phasePace}`}>{p.pace}</span>}
          />
        ))}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ garmin_stato */

const WATCH_TITLE: Record<WatchState["state"], string> = {
  ok: "È sul tuo orologio",
  pending: "Sta arrivando all’orologio",
  failed: "Non è arrivata all’orologio",
  unknown: "Stato dell’orologio",
};

export function WatchSheet({ open, onClose, watch, workoutTitle, onRetry, retrying }: { open: boolean; onClose: () => void; watch: WatchState; workoutTitle: string; onRetry?: () => void; retrying?: boolean }) {
  const lead =
    watch.state === "ok"
      ? "Se la sposti o la adatti la aggiorno io."
      : watch.state === "pending"
        ? "La sto inviando a Garmin Connect: l’orologio la prende alla prossima sincronizzazione."
        : watch.state === "failed"
          ? "L’invio a Garmin Connect non è riuscito. Il piano resta valido: riprovo quando vuoi."
          : "Non ho ancora una risposta da Garmin Connect.";
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={WATCH_TITLE[watch.state]}
      heading={
        <>
          <LineArt name="garmin" size={115} className={s.sheetArt} />
          <h2 className="t-disp">{WATCH_TITLE[watch.state]}</h2>
        </>
      }
      track="garmin_stato"
      footer={
        <>
          {watch.state === "failed" && onRetry && (
            <Button busy={retrying} onClick={onRetry} data-track="garmin_stato.retry">
              Riprova l’invio
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} data-track="garmin_stato.close">
            Chiudi
          </Button>
        </>
      }
    >
      <p className={s.sheetLead} role={watch.state === "failed" ? "alert" : undefined}>
        {watch.device ? `${watch.device}. ` : ""}
        {lead}
      </p>
      <div>
        {watch.lastCheck && <Row label="Ultimo controllo" value={watch.lastCheck} />}
        <Row label="Allenamento" value={workoutTitle} />
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ cibo */

export function FoodSheet({ open, onClose, advice, rows, loading, error }: { open: boolean; onClose: () => void; advice: string | null; rows: readonly FoodRowVM[]; loading: boolean; error: boolean }) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Cibo di oggi"
      heading={
        <>
          <LineArt name="cibo" size={104} className={s.sheetArt} />
          <h2 className="t-disp">Cibo di oggi</h2>
        </>
      }
      track="cibo"
      footer={
        <>
          <Button href="/today/cibo" data-track="cibo.log-meal">
            Segna un pasto
          </Button>
          <Button href="/today/cibo/diario" variant="ghost" data-track="cibo.diary">
            Diario
          </Button>
        </>
      }
    >
      {advice && <p className={s.sheetLead}>{advice}</p>}
      {loading && <p className={s.sheetLead}>Calcolo le indicazioni di oggi…</p>}
      {error && (
        <p className={s.sheetLead} role="alert">
          Le indicazioni non sono disponibili ora: puoi comunque segnare i pasti.
        </p>
      )}
      <div>
        {rows.map((r) => (
          <Row key={r.key} label={r.label} sub={r.sub} value={r.value} />
        ))}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ checkin */

const BODIES: readonly { value: CheckInBody; label: string }[] = [
  { value: "bene", label: "Bene" },
  { value: "stanco", label: "Stanco" },
  { value: "dolore", label: "Dolore" },
];

export interface CheckinSheetProps {
  open: boolean;
  onClose: () => void;
  date: string;
  /** "oggi" or "ieri". */
  dayLabel: "oggi" | "ieri";
  /** A run happened: the effort slider is asked. */
  trained: boolean;
  existing: CheckIn | null;
  /** Saves (useSaveCheckIn contract); resolves when stored. */
  onSave: (checkin: CheckIn) => Promise<void>;
}

/** Check-in with Fiato (mock-up checkin, checkin_dolore): effort slider with Fiato's
 * crossfade, body chips, pain areas when "Dolore". "Fatto" saves and closes. */
export function CheckinSheet({ open, onClose, date, dayLabel, trained, existing, onSave }: CheckinSheetProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      full
      title={dayLabel === "oggi" ? "Com’è andata?" : "Com’è andata ieri?"}
      heading={
        <h2 className={s.checkinHead}>
          <span className="t-ser">Com’è</span> <span className="t-disp">{dayLabel === "oggi" ? "andata?" : "andata ieri?"}</span>
        </h2>
      }
      track="checkin"
    >
      {open && <CheckinBody key={date} date={date} trained={trained} existing={existing} onSave={onSave} onDone={onClose} />}
    </Sheet>
  );
}

function CheckinBody({ date, trained, existing, onSave, onDone }: { date: string; trained: boolean; existing: CheckIn | null; onSave: CheckinSheetProps["onSave"]; onDone: () => void }) {
  const [effort, setEffort] = useState<Effort>(() => (existing?.effort ? (EFFORTS.indexOf(existing.effort) as Effort) : 1));
  const [body, setBody] = useState<CheckInBody | null>(existing?.body ?? null);
  const [area, setArea] = useState<PainArea | null>(existing?.pain_area ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const missing = !body ? "scegli_corpo" : body === "dolore" && !area ? "scegli_zona" : null;

  const save = async () => {
    if (missing || saving || !body) return;
    setSaving(true);
    setError(false);
    try {
      await onSave({ date, effort: trained ? EFFORTS[effort] : null, body, pain_area: body === "dolore" ? area : null });
      hapticConfirm(null);
      onDone();
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={s.checkin}>
      {trained ? (
        <FiatoCheckin value={effort} onChange={setEffort} size={190} />
      ) : (
        <div className={s.checkinStill}>
          <Fiato mood={body === "dolore" ? "dolore" : body === "stanco" ? "dura" : "neutro"} size={180} />
        </div>
      )}
      <div className={`t-lbl ${s.center}`} id="checkin-body-label">
        E il corpo?
      </div>
      <ChipGroup label="E il corpo?" options={BODIES} value={body} onChange={setBody} equal track="checkin.body" />
      {body === "dolore" && (
        <div role="group" aria-label="Dove fa male" className={`ui-chips ${s.mt}`}>
          {PAIN_AREAS.map(([value, label]) => (
            <Chip key={value} selected={area === value} onClick={() => setArea(area === value ? null : value)} data-track={`checkin.pain.${value}`}>
              {label}
            </Chip>
          ))}
        </div>
      )}
      {error && (
        <p className={s.error} role="alert">
          Non sono riuscito a salvare il check-in. Controlla la connessione e riprova.
        </p>
      )}
      <div className={s.checkinFoot}>
        <Button
          busy={saving}
          busyLabel="Salvo…"
          disabled={!!missing}
          disabledReason={missing ?? undefined}
          onClick={save}
          data-track="checkin.done"
        >
          Fatto
        </Button>
      </div>
    </div>
  );
}
