"use client";

import { useState } from "react";
import { NutrientMark } from "./Marks";
import { missingLine, NUTRIENT, type DayMacro, type DayVM, type Nutrient } from "./model";
import s from "./cibo.module.css";

const SIZE = 124;
const STROKE = 12;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;

function Arc({ part, tone }: { part: number; tone: "before" | "meal" }) {
  if (part <= 0) return null;
  return <circle className={s.arc} data-tone={tone} cx={SIZE / 2} cy={SIZE / 2} r={R} strokeWidth={STROKE} strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(1, part))} />;
}

/** Anello di un nutriente: la parte tenue è ciò che c'era, quella piena è questo pasto. */
function DayRing({ nutrient, macro, add, progress, diary, active, dim, onActive }: { nutrient: "carb" | "protein"; macro: DayMacro; add: number | null; progress: number; diary: boolean; active: boolean; dim: boolean; onActive: (n: Nutrient | null) => void }) {
  const target = macro.target;
  const total = macro.before + (add ?? 0) * progress;
  const scale = target ? target[0] : Math.max(1, macro.before + (add ?? 0));
  const after = Math.round(macro.before + (add ?? 0));
  const line = diary
    ? { lead: target ? "obiettivo" : "", value: target ? `${target[0]}–${target[1]} g` : "obiettivo non disponibile" }
    : add != null
      ? { lead: "dopo questo pasto:", value: target ? `${after} di ${target[0]} g` : `${after} g` }
      : { lead: "finora", value: target ? `${after} di ${target[0]} g` : `${after} g` };
  return (
    <button
      type="button"
      className={s.ringBtn}
      data-nu={nutrient}
      data-active={active || undefined}
      data-dim={dim || undefined}
      aria-pressed={active}
      onPointerEnter={(e) => e.pointerType === "mouse" && onActive(nutrient)}
      onPointerLeave={(e) => e.pointerType === "mouse" && onActive(null)}
      onClick={() => onActive(active ? null : nutrient)}
      data-track={`${diary ? "diario" : "pasto"}.ring.${nutrient}`}
    >
      <span className={s.ringName}>
        <NutrientMark nutrient={nutrient} />
        {NUTRIENT[nutrient].name}
      </span>
      <span className={s.ring}>
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <circle className={s.track} cx={SIZE / 2} cy={SIZE / 2} r={R} strokeWidth={STROKE} />
          {add != null ? (
            <>
              <Arc part={total / scale} tone="meal" />
              <Arc part={macro.before / scale} tone="before" />
            </>
          ) : (
            <Arc part={total / scale} tone="meal" />
          )}
        </svg>
        <span className={`t-num ${s.ringValue}`}>
          {Math.round(total)}
          <small>g</small>
        </span>
      </span>
      <span className={s.ringLine}>
        {line.lead} <b>{line.value}</b>
      </span>
    </button>
  );
}

/** I due anelli del giorno. Passandoci sopra col cursore, o toccandoli, uno si accende. */
export function DayCard({ day, add, progress, diary = false, active, onActive }: { day: DayVM; add: { carb: number; protein: number } | null; progress: number; diary?: boolean; active?: Nutrient | null; onActive?: (n: Nutrient | null) => void }) {
  const [own, setOwn] = useState<Nutrient | null>(null);
  const lit = active === undefined ? own : active;
  const light = onActive ?? setOwn;
  const carb = day.carb.before + (add?.carb ?? 0);
  const protein = day.protein.before + (add?.protein ?? 0);
  const missing = missingLine(day, carb, protein);
  return (
    <section className={s.card} aria-label={diary ? "La giornata" : add ? "La giornata dopo questo pasto" : "La giornata finora"}>
      <div className="t-lbl">La tua giornata</div>
      <div className={s.rings}>
        {(["carb", "protein"] as const).map((n) => (
          <DayRing key={n} nutrient={n} macro={day[n]} add={add ? add[n] : null} progress={progress} diary={diary} active={lit === n} dim={(lit === "carb" || lit === "protein") && lit !== n} onActive={light} />
        ))}
      </div>
      {missing && <p className={s.missing}>{missing}</p>}
    </section>
  );
}
