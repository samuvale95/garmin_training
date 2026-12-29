"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Fiato, Icon, ScreenHeader, Skeleton } from "@/components/v2";
import { confirm as hapticConfirm } from "@/lib/haptics";
import { useMotionEnabled } from "@/lib/motion";
import type { FoodEntry } from "@/lib/types";
import { DayCard } from "./DayRings";
import { MealIcon } from "./Marks";
import { MEALS, parse, show, type DayVM, type MealKey, type Nutrient, type PastoActions } from "./model";
import { NumberDrag } from "./NumberDrag";
import { PlateStage } from "./Plate";
import s from "./cibo.module.css";

export interface PastoNewProps {
  initialMeal: MealKey;
  initialEntry?: FoodEntry | null;
  /** Stati di partenza per le pagine di prova. */
  initialText?: string;
  initialBusy?: "estimate" | null;
  initialError?: string | null;
  initialSaved?: boolean;
  day: DayVM;
  actions: PastoActions;
  onSaved: (mealLabel: string) => void;
  back?: string;
}

type Fields = { carb: string; protein: string; kcal: string };

const fieldsOf = (e: FoodEntry | null): Fields => ({ carb: show(e?.carb_g), protein: show(e?.protein_g), kcal: show(e?.kcal) });

/** 0 → 1 quando arriva una stima; subito 1 con il movimento ridotto. */
function useCountUp(run: boolean): number {
  const { reduced } = useMotionEnabled();
  const [progress, setProgress] = useState(run ? 0 : 1);
  useEffect(() => {
    if (!run || reduced) return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - start) / 900));
      setProgress(1 - (1 - k) ** 3);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [run, reduced]);
  return run && !reduced ? progress : 1;
}

/** Numeri della stima e anelli del giorno: salgono insieme. */
function Result({ entry, fields, setFields, day }: { entry: FoodEntry | null; fields: Fields; setFields: (f: Fields) => void; day: DayVM }) {
  const progress = useCountUp(!!entry);
  const [active, setActive] = useState<Nutrient | null>(null);
  const unread = !!entry && entry.confidence == null;
  const changed = !!entry && !unread && (Object.keys(fields) as (keyof Fields)[]).some((k) => fieldsOf(entry)[k] !== fields[k]);
  return (
    <>
      {entry && (
        <section aria-label="Stima del pasto">
          {unread && (
            <p className={s.note} role="alert">
              Non sono riuscito a stimarlo: scrivi tu i numeri.
            </p>
          )}
          <div className={s.tiles}>
            {(["carb", "protein", "kcal"] as const).map((n) => (
              <NumberDrag key={n} nutrient={n} value={fields[n]} progress={progress} active={active === n} onActive={(on) => setActive(on ? n : null)} onChange={(v) => setFields({ ...fields, [n]: v })} />
            ))}
          </div>
          <p className={s.hint}>
            {changed ? (
              <button type="button" className={s.link} onClick={() => setFields(fieldsOf(entry))} data-track="pasto.restore">
                Torna alla stima
              </button>
            ) : (
              <span>Trascina un numero di lato, oppure toccalo e scrivi.</span>
            )}
          </p>
        </section>
      )}
      <DayCard day={day} add={entry ? { carb: parse(fields.carb) ?? 0, protein: parse(fields.protein) ?? 0 } : null} progress={progress} active={active} onActive={setActive} />
    </>
  );
}

function Saved({ mealLabel, day, fields, onDiary, onAgain }: { mealLabel: string; day: DayVM; fields: Fields; onDiary: () => void; onAgain: () => void }) {
  return (
    <div className={s.saved}>
      <div className={s.savedFiato}>
        <Fiato mood="facile" size={190} />
      </div>
      <h2 className={s.head} role="status">
        <span className="t-disp">{mealLabel}</span> <span className="t-ser">salvato</span>
      </h2>
      <DayCard day={day} add={{ carb: parse(fields.carb) ?? 0, protein: parse(fields.protein) ?? 0 }} progress={1} />
      <div className={s.actions}>
        <Button onClick={onDiary} data-track="pasto.saved.diary">
          Vai al diario
        </Button>
        <Button variant="ghost" onClick={onAgain} data-track="pasto.saved.again">
          Segna un altro pasto
        </Button>
      </div>
    </div>
  );
}

/** Segna un pasto, proposta: ogni pasto ha la sua ora del giorno, ogni nutriente il suo
 * colore; la stima arriva mostrando la giornata prima e dopo. */
export function PastoNew({ initialMeal, initialEntry = null, initialText, initialBusy = null, initialError = null, initialSaved = false, day, actions, onSaved, back = "/today" }: PastoNewProps) {
  const [meal, setMeal] = useState<MealKey>(initialMeal);
  const [text, setText] = useState(initialText ?? initialEntry?.description ?? "");
  const [entry, setEntry] = useState<FoodEntry | null>(initialEntry);
  const [fields, setFields] = useState<Fields>(() => fieldsOf(initialEntry));
  const [busy, setBusy] = useState<"estimate" | "save" | "discard" | null>(initialBusy);
  const [error, setError] = useState<string | null>(initialError);
  const [saved, setSaved] = useState(initialSaved);
  const [arrival, setArrival] = useState(0);
  const actionsRef = useRef<HTMLDivElement>(null);
  const { reduced } = useMotionEnabled();
  const mealLabel = MEALS.find((m) => m.value === meal)?.label ?? "Pasto";
  const unread = !!entry && entry.confidence == null;

  // Una stima appena arrivata si porta in vista insieme a «Salva».
  useEffect(() => {
    if (arrival) actionsRef.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [arrival, reduced]);

  const take = (e: FoodEntry) => {
    setEntry(e);
    setFields(fieldsOf(e));
    setArrival((n) => n + 1);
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
      const was = fieldsOf(entry);
      const changed = was.carb !== fields.carb || was.protein !== fields.protein || was.kcal !== fields.kcal;
      await actions.save(entry, changed ? { carb_g: parse(fields.carb), protein_g: parse(fields.protein), kcal: parse(fields.kcal) } : null);
      hapticConfirm(null);
      setSaved(true);
    } catch {
      setError("Non sono riuscito a salvare. Riprova.");
    } finally {
      setBusy(null);
    }
  };

  const discard = async () => {
    if (!entry || busy) return;
    setBusy("discard");
    setError(null);
    try {
      await actions.discard(entry);
      setEntry(null);
      setFields(fieldsOf(null));
    } catch {
      setError("Non sono riuscito a scartarlo. Riprova.");
    } finally {
      setBusy(null);
    }
  };

  const again = () => {
    setSaved(false);
    setEntry(null);
    setFields(fieldsOf(null));
    setText("");
  };

  const heading = entry ? (unread ? ["Scrivili", "tu"] : ["la stima", "Ecco"]) : ["Cosa c’è", "nel piatto?"];

  return (
    <div className={`${s.tokens} ${s.root} ${s.wide}`} data-meal={meal}>
      <div className={s.sky} aria-hidden="true" />
      <ScreenHeader title={mealLabel} back={back} />
      {saved ? (
        <Saved mealLabel={mealLabel} day={day} fields={fields} onDiary={() => onSaved(mealLabel)} onAgain={again} />
      ) : (
        <div className={s.columns}>
          <div className={s.col}>
            <div role="group" aria-label="Quale pasto" className={s.meals}>
              {MEALS.map((m) => (
                <button key={m.value} type="button" className={`${s.tokens} ${s.meal}`} data-meal={m.value} aria-pressed={meal === m.value} onClick={() => setMeal(m.value)} data-track={`pasto.meal.${m.value}`}>
                  <MealIcon meal={m.value} />
                  <span>{m.label}</span>
                </button>
              ))}
            </div>
            <PlateStage />
            <h2 className={s.head}>
              {entry && !unread ? (
                <>
                  <span className="t-ser">{heading[1]}</span> <span className="t-disp">{heading[0]}</span>
                </>
              ) : (
                <>
                  <span className="t-ser">{heading[0]}</span> <span className="t-disp">{heading[1]}</span>
                </>
              )}
            </h2>
            <div className={s.ask}>
              <Icon name="mic" size={18} />
              <textarea
                rows={1}
                value={text}
                maxLength={400}
                aria-label="Cosa hai mangiato"
                placeholder="Es. pasta al pomodoro e un’insalata"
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
            {!entry && (
              <>
                {error && (
                  <p className={s.error} role="alert">
                    {error}
                  </p>
                )}
                <div className={s.actions}>
                  <Button busy={busy === "estimate"} busyLabel="Stimo…" disabled={text.trim().length < 2} disabledReason="scrivi_pasto" onClick={estimate} data-track="pasto.estimate">
                    Stima
                  </Button>
                </div>
              </>
            )}
          </div>

          <div className={s.col}>
            {busy === "estimate" && (
              <section aria-label="Stima in corso">
                <p className={s.note} role="status">
                  Sto stimando il piatto…
                </p>
                <div className={s.tiles}>
                  {(["carb", "protein", "kcal"] as const).map((n) => (
                    <div key={n} className={s.tile} data-nu={n}>
                      <Skeleton height={92} radius={14} />
                    </div>
                  ))}
                </div>
              </section>
            )}
            <Result key={arrival} entry={entry} fields={fields} setFields={setFields} day={day} />
            {entry && (
              <>
                {error && (
                  <p className={s.error} role="alert">
                    {error}
                  </p>
                )}
                <div ref={actionsRef} className={s.actions}>
                  <Button busy={busy === "save"} busyLabel="Salvo…" onClick={save} data-track="pasto.save">
                    Salva
                  </Button>
                  <Button variant="ghost" busy={busy === "discard"} onClick={discard} data-track="pasto.discard">
                    Scarta
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
