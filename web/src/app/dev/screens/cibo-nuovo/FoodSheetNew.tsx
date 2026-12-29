"use client";

import { Button, Sheet } from "@/components/v2";
import type { FoodRowVM } from "@/components/v2/oggi/viewModel";
import { MealIcon, NutrientMark } from "./Marks";
import { mealIn, nutrientIn, type MealKey } from "./model";
import { PlateStage } from "./Plate";
import s from "./cibo.module.css";

export function FoodSheetNew({ open, onClose, meal, advice, rows, loading, error, addHref, diaryHref }: { open: boolean; onClose: () => void; meal: MealKey; advice: string | null; rows: readonly FoodRowVM[]; loading: boolean; error: boolean; addHref: string; diaryHref: string }) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Cibo di oggi"
      heading={
        <div className={`${s.tokens} ${s.sheetHead}`} data-meal={meal}>
          <PlateStage small />
          <h2 className={s.head}>
            <span className="t-disp">Cibo</span> <span className="t-ser">di oggi</span>
          </h2>
        </div>
      }
      track="cibo"
      footer={
        <>
          <Button href={addHref} data-track="cibo.log-meal">
            Segna un pasto
          </Button>
          <Button href={diaryHref} variant="ghost" data-track="cibo.diary">
            Diario
          </Button>
        </>
      }
    >
      <div className={`${s.tokens} ${s.sheet}`} data-meal={meal}>
        {advice && <p className={s.lead}>{advice}</p>}
        {loading && <p className={s.lead}>Calcolo le indicazioni di oggi…</p>}
        {error && (
          <p className={s.lead} role="alert">
            Le indicazioni non sono disponibili ora: puoi comunque segnare i pasti.
          </p>
        )}
        {rows.length > 0 && (
          <div className={`${s.card} ${s.list}`}>
            {rows.map((r) => {
              const rowMeal = mealIn(r.label);
              const nutrient = nutrientIn(r.value);
              // «40 g di carboidrati»: quantità e nutriente si leggono su due righe.
              const [, amount = r.value, word] = /^(.*\bg) di (.+)$/.exec(r.value) ?? [];
              return (
                <div key={r.key} className={`ui-row ${s.row}`}>
                  <span className={`${s.tokens} ${s.badge}`} data-meal={rowMeal ?? "durante"}>
                    <MealIcon meal={rowMeal ?? "durante"} />
                  </span>
                  <span className="ui-row-main">
                    <span>{r.label}</span>
                    <span className="ui-row-sub">{r.sub}</span>
                  </span>
                  <span className={`${s.value} ${s.qty}`} data-nu={nutrient ?? undefined}>
                    <span className={s.amount}>
                      {nutrient && <NutrientMark nutrient={nutrient} />}
                      {amount}
                    </span>
                    {word && <span className={s.word}>{word}</span>}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
}
