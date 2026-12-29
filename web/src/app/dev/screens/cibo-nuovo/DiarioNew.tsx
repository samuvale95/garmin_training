"use client";

import Link from "next/link";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button, Icon, ScreenHeader, Skeleton } from "@/components/v2";
import { tick } from "@/lib/haptics";
import { DayCard } from "./DayRings";
import { MealIcon, NutrientMark } from "./Marks";
import { mealIn, nutrientIn, type DayVM } from "./model";
import s from "./cibo.module.css";

export interface DiarioNewVM {
  dateLabel: string;
  carb: { logged: number; target: [number, number] | null };
  protein: { logged: number; target: [number, number] | null };
  rows: { key: string; label: string; sub: string; value: string; href?: string }[];
  history: { values: number[]; labels: [string, string] } | null;
  loading: boolean;
  error: boolean;
}

/** 14 giorni di carboidrati: si leggono passando col cursore o scorrendo col dito. Il
 * valore scelto si scrive sopra il grafico, mai sopra le colonne. */
function History({ values, labels, target }: { values: number[]; labels: [string, string]; target: number | null }) {
  const [active, setActive] = useState<number | null>(null);
  const last = values.length - 1;
  const at = active ?? last;
  const top = Math.max(1, target ?? 0, ...values) * 1.06;

  const read = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.min(last, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * values.length)));
    if (i !== active) {
      tick(null);
      setActive(i);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    setActive(Math.min(last, Math.max(0, at + by)));
  };

  const ago = last - at;
  const day = ago === 0 ? "oggi" : ago === 1 ? "ieri" : `${ago} giorni fa`;
  return (
    <section className={s.card} aria-label="Carboidrati, ultimi 14 giorni" data-nu="carb">
      <div className="t-lbl">Ultimi {values.length} giorni</div>
      <p className={s.reading}>
        <NutrientMark nutrient="carb" />
        <b className="t-num">{Math.round(values[at])} g</b>
        <span>di carboidrati, {day}</span>
      </p>
      <div
        className={s.bars}
        role="slider"
        tabIndex={0}
        aria-label="Carboidrati giorno per giorno"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={at}
        aria-valuetext={`${Math.round(values[at])} grammi, ${day}`}
        onPointerDown={read}
        onPointerMove={read}
        onPointerLeave={() => setActive(null)}
        onPointerCancel={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
        data-track="diario.history"
      >
        {target != null && <i className={s.goal} style={{ bottom: `${(target / top) * 100}%` }} aria-hidden="true" />}
        {values.map((v, i) => (
          <span key={i} className={s.bar} data-on={i === at || undefined} data-today={i === last || undefined} style={{ height: `${Math.max(3, (v / top) * 100)}%` }} aria-hidden="true" />
        ))}
      </div>
      <div className={s.axis}>
        <span>{labels[0]}</span>
        <span>{target != null && `linea tratteggiata: ${target} g`}</span>
        <span>{labels[1]}</span>
      </div>
    </section>
  );
}

export function DiarioNew({ vm, addHref, back = "/today" }: { vm: DiarioNewVM; addHref: string; back?: string }) {
  const day: DayVM = { carb: { before: vm.carb.logged, target: vm.carb.target }, protein: { before: vm.protein.logged, target: vm.protein.target } };
  return (
    <div className={`${s.tokens} ${s.root} ${s.wide}`} data-meal="pranzo">
      <div className={s.sky} aria-hidden="true" />
      <ScreenHeader title="Diario" sub={vm.dateLabel} back={back} />
      {vm.loading ? (
        <div className={s.columns} role="status" aria-label="Carico il diario">
          <div className={s.col}>
            <Skeleton height={260} radius={26} />
          </div>
          <div className={s.col}>
            <Skeleton height={200} radius={26} />
          </div>
        </div>
      ) : (
        <div className={s.columns}>
          <div className={s.col}>
            <DayCard day={day} add={null} progress={1} diary />
            {vm.error && (
              <p className={s.error} role="alert">
                Alcuni dati del diario non sono disponibili ora. Riprova tra poco.
              </p>
            )}
            <div className={s.actions}>
              <Button href={addHref} data-track="diario.add">
                Segna un pasto
              </Button>
            </div>
          </div>
          <div className={s.col}>
            <section className={`${s.card} ${s.list}`} aria-label="Pasti di oggi">
              {vm.rows.length === 0 && <p className={s.empty}>Ancora nessun pasto segnato oggi.</p>}
              {vm.rows.map((r) => {
                const meal = mealIn(r.label);
                const nutrient = nutrientIn(r.value);
                const body = (
                  <>
                    <span className={`${s.tokens} ${s.badge}`} data-meal={meal ?? "pranzo"}>
                      <MealIcon meal={meal ?? "pranzo"} />
                    </span>
                    <span className="ui-row-main">
                      <span>{r.label}</span>
                      <span className="ui-row-sub">{r.sub}</span>
                    </span>
                    {nutrient ? (
                      <span className={s.value} data-nu={nutrient}>
                        <NutrientMark nutrient={nutrient} />
                        {r.value}
                      </span>
                    ) : (
                      <span className={s.value}>{r.href ? "Segna" : r.value}</span>
                    )}
                    {r.href && (
                      <span className="ui-row-chev">
                        <Icon name="chev" size={18} />
                      </span>
                    )}
                  </>
                );
                return r.href ? (
                  <Link key={r.key} href={r.href} className={`ui-row ${s.row}`} data-track="diario.meal">
                    {body}
                  </Link>
                ) : (
                  <div key={r.key} className={`ui-row ${s.row}`}>
                    {body}
                  </div>
                );
              })}
            </section>
            {vm.history && <History values={vm.history.values} labels={vm.history.labels} target={vm.carb.target?.[0] ?? null} />}
          </div>
        </div>
      )}
    </div>
  );
}
