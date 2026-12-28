"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Button, ChipGroup, Field, Fiato, Icon, LineArt, Row, ScreenHeader, Skeleton, Stat, StatGroup, Card } from "..";
import { shareText } from "@/lib/completedWeek";
import { confirm as hapticConfirm } from "@/lib/haptics";
import type { FoodEntry } from "@/lib/types";
import { LineChart, Ring } from "./Charts";
import { primeMinutes } from "./model";
import s from "./oggi.module.css";

/* ------------------------------------------------------------------ pasto */

export interface MealOption {
  value: string;
  label: string;
}

export interface PastoActions {
  describe: (text: string) => Promise<FoodEntry>;
  photo: (file: File) => Promise<FoodEntry>;
  /** Corrected numbers, or null to keep the estimate as is. */
  save: (entry: FoodEntry, fields: { carb_g: number | null; protein_g: number | null; kcal: number | null } | null) => Promise<void>;
  discard: (entry: FoodEntry) => Promise<void>;
}

const parse = (v: string) => {
  const n = Number(v.replace(",", "."));
  return v.trim() === "" || !Number.isFinite(n) || n < 0 ? null : n;
};
const show = (v: number | null | undefined) => (v == null ? "" : String(Math.round(v)));

/** Segna un pasto (mock-up pasto): which meal, what was eaten in words (or a photo), the
 * estimate in three numbers, correct it if you want, save. */
export function PastoScreen({ meals, initialMeal, initialEntry = null, actions, onSaved }: { meals: readonly MealOption[]; initialMeal: string; initialEntry?: FoodEntry | null; actions: PastoActions; onSaved: (mealLabel: string) => void }) {
  const [meal, setMeal] = useState(initialMeal);
  const [text, setText] = useState(initialEntry?.description ?? "");
  const [entry, setEntry] = useState<FoodEntry | null>(initialEntry);
  const [edit, setEdit] = useState(false);
  const [carb, setCarb] = useState(show(initialEntry?.carb_g));
  const [protein, setProtein] = useState(show(initialEntry?.protein_g));
  const [kcal, setKcal] = useState(show(initialEntry?.kcal));
  const [busy, setBusy] = useState<"estimate" | "save" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mealLabel = meals.find((m) => m.value === meal)?.label ?? "Pasto";
  const unread = !!entry && entry.confidence == null;
  const editing = edit || unread;

  const take = (e: FoodEntry) => {
    setEntry(e);
    setCarb(show(e.carb_g));
    setProtein(show(e.protein_g));
    setKcal(show(e.kcal));
    setEdit(false);
  };

  const estimate = async () => {
    if (text.trim().length < 2 || busy) return;
    setBusy("estimate");
    setError(null);
    try {
      take(await actions.describe(text.trim()));
    } catch {
      setError("Non sono riuscito a stimare il pasto. Controlla la connessione e riprova.");
    } finally {
      setBusy(null);
    }
  };

  const fromPhoto = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy("estimate");
    setError(null);
    try {
      const e = await actions.photo(file);
      take(e);
      if (e.description) setText(e.description);
    } catch {
      setError("Non sono riuscito a leggere la foto. Riprova o scrivi cosa hai mangiato.");
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!entry || busy) return;
    setBusy("save");
    setError(null);
    try {
      const changed = editing && (show(entry.carb_g) !== carb || show(entry.protein_g) !== protein || show(entry.kcal) !== kcal);
      await actions.save(entry, changed ? { carb_g: parse(carb), protein_g: parse(protein), kcal: parse(kcal) } : null);
      hapticConfirm(null);
      onSaved(mealLabel);
    } catch {
      setError("Non sono riuscito a salvare. Riprova.");
      setBusy(null);
    }
  };

  const discard = async () => {
    if (!entry || busy) return;
    setBusy("discard");
    try {
      await actions.discard(entry);
      setEntry(null);
    } catch {
      setError("Non sono riuscito a scartarlo. Riprova.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <ScreenHeader title={mealLabel} back="/today" />
      <div className={s.pad}>
        <LineArt name="cibo" size={126} />
        <ChipGroup label="Quale pasto" options={meals} value={meal} onChange={setMeal} track="pasto.meal" />
        <div className={s.ask}>
          <Icon name="mic" size={18} />
          <textarea
            rows={1}
            value={text}
            maxLength={400}
            aria-label="Cosa hai mangiato"
            placeholder="Cosa hai mangiato? Es. pasta al pomodoro e un’insalata"
            onChange={(e) => setText(e.target.value)}
            readOnly={!!entry}
            data-track="pasto.text"
          />
          {!entry && (
            <label className={s.camera} aria-label="Fotografa il piatto" data-track="pasto.photo">
              <Icon name="camera" size={20} />
              <input type="file" accept="image/*" capture="environment" onChange={(e) => void fromPhoto(e.target.files?.[0])} />
            </label>
          )}
        </div>

        {busy === "estimate" && (
          <Card inset aria-label="Stima in corso">
            <Skeleton height={44} />
          </Card>
        )}
        {entry && !editing && (
          <Card inset aria-label="Stima del pasto">
            <StatGroup>
              <Stat value={entry.carb_g != null ? `${Math.round(entry.carb_g)} g` : "—"} label="carbo" />
              <Stat value={entry.protein_g != null ? `${Math.round(entry.protein_g)} g` : "—"} label="proteine" />
              <Stat value={entry.kcal != null ? Math.round(entry.kcal) : "—"} label="kcal" />
            </StatGroup>
          </Card>
        )}
        {entry && editing && (
          <div className={`${s.fields} ${s.mt}`}>
            <Field label="Carbo" unit="g" inputMode="decimal" value={carb} onChange={(e) => setCarb(e.target.value)} />
            <Field label="Proteine" unit="g" inputMode="decimal" value={protein} onChange={(e) => setProtein(e.target.value)} />
            <Field label="Kcal" inputMode="decimal" value={kcal} onChange={(e) => setKcal(e.target.value)} />
          </div>
        )}
        {entry && (
          <p className={s.tiny}>
            {unread ? "Non sono riuscito a stimarlo: scrivi tu i numeri." : "Stima: "}
            {!unread && !edit && (
              <button type="button" className={s.link} onClick={() => setEdit(true)} data-track="pasto.correct">
                correggila se vuoi
              </button>
            )}
          </p>
        )}
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
      </div>
      <div className={`${s.pad} ${s.sheetActions}`}>
        {entry ? (
          <>
            <Button busy={busy === "save"} busyLabel="Salvo…" onClick={save} data-track="pasto.save">
              Salva
            </Button>
            <Button variant="ghost" busy={busy === "discard"} onClick={discard} data-track="pasto.discard">
              Scarta
            </Button>
          </>
        ) : (
          <Button busy={busy === "estimate"} busyLabel="Stimo…" disabled={text.trim().length < 2} disabledReason="scrivi_pasto" onClick={estimate} data-track="pasto.estimate">
            Stima
          </Button>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ diario */

export interface MacroVM {
  logged: number;
  target: [number, number] | null;
}

export interface DiarioVM {
  dateLabel: string;
  carb: MacroVM;
  protein: MacroVM;
  rows: { key: string; label: string; sub: string; value: string; href?: string }[];
  history: { values: number[]; labels: [string, string] } | null;
  loading: boolean;
  error: boolean;
}

function MacroRing({ m, label }: { m: MacroVM; label: string }) {
  const pct = m.target ? (m.logged / m.target[1]) * 100 : null;
  return (
    <div className={s.ringCol}>
      <Ring value={pct} display={Math.round(m.logged)} size={96} stroke={9} sub={`g ${label}`} label={`${Math.round(m.logged)} grammi di ${label}${m.target ? ` su ${m.target[0]}–${m.target[1]}` : ""}`} />
      <span className={s.ringNote}>{m.target ? `su ${m.target[0]}–${m.target[1]} g` : "obiettivo non disponibile"}</span>
    </div>
  );
}

/** Diario (mock-up diario): the day's carbohydrate and protein against the targets as
 * rings, the meals, the last 14 days. */
export function DiarioScreen({ vm }: { vm: DiarioVM }) {
  return (
    <>
      <ScreenHeader title="Diario" sub={vm.dateLabel} back="/today" />
      {vm.loading ? (
        <div className={s.loading}>
          <Skeleton height={110} radius={26} />
          <Skeleton height={180} radius={26} />
        </div>
      ) : (
        <>
          <div className={s.rings}>
            <MacroRing m={vm.carb} label="carbo" />
            <MacroRing m={vm.protein} label="proteine" />
          </div>
          {vm.error && (
            <p className={`${s.pad} ${s.error}`} role="alert">
              Alcuni dati del diario non sono disponibili ora. Riprova tra poco.
            </p>
          )}
          <Card variant="flat" aria-label="Pasti di oggi">
            {vm.rows.map((r) => (
              <Row key={r.key} label={r.label} sub={r.sub} value={r.value} href={r.href} data-track="diario.meal" />
            ))}
          </Card>
          {vm.history && (
            <Card aria-label="Carboidrati, ultimi 14 giorni">
              <div className="t-lbl">Ultimi 14 giorni</div>
              <div className={s.mt}>
                <LineChart values={vm.history.values} height={80} xLabels={vm.history.labels} format={(v) => `${Math.round(v)} g carbo`} label="Carboidrati degli ultimi 14 giorni: trascina per leggerli" />
              </div>
            </Card>
          )}
          <div className={s.cta}>
            <Button href="/today/cibo" data-track="diario.add">
              Segna un pasto
            </Button>
          </div>
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ festa */

const noop = () => () => {};

export interface FestaVM {
  streak: number;
  done: number;
  planned: number;
  minutes: number;
  /** Mon..Sun: a session was done that day. */
  days: boolean[];
}

/** Settimana completa (mock-up festa): Fiato in festa, the seven days light up, the
 * streak grows. Shown once at the end of a complete week. */
export function FestaScreen({ vm }: { vm: FestaVM }) {
  const router = useRouter();
  const canShare = useSyncExternalStore(noop, () => typeof navigator !== "undefined" && typeof navigator.share === "function", () => false);
  const text = `${vm.done} di ${vm.planned} sedute, ${primeMinutes(vm.minutes)}.`;
  return (
    <div className={s.festa}>
      <div className={s.festaBody}>
        <h1 className="sr-only">Settimana completa</h1>
        <Fiato mood="festa" size={220} />
        <div className={s.dots7} aria-label={`Giorni con allenamento: ${vm.days.filter(Boolean).length} su 7`} role="img">
          {vm.days.map((on, i) => (
            <i key={i} data-on={on || undefined} style={{ ["--i" as string]: i }} />
          ))}
        </div>
        <div className={`t-disp ${s.festaNum}`}>{vm.streak}</div>
        <div className={`t-ser ${s.festaSer}`}>{vm.streak === 1 ? "settimana completa" : "settimane di fila"}</div>
        <p className={s.festaText}>{text}</p>
      </div>
      <div className={s.festaFoot}>
        <Button onClick={() => router.push("/today")} data-track="festa.continue">
          Continua
        </Button>
        {canShare && (
          <Button
            variant="ghost"
            onClick={() =>
              navigator
                .share({ title: "Passo", text: shareText(text, vm.streak) })
                .then(() => hapticConfirm(null))
                .catch(() => undefined)
            }
            data-track="festa.share"
          >
            Condividi
          </Button>
        )}
      </div>
    </div>
  );
}
