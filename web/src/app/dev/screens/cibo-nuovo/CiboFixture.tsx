"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Segmented } from "@/components/v2";
import { THEMES, useTheme, type Theme } from "@/lib/theme";
import { useScreenReady } from "@/lib/useScreenReady";
import { DiarioNew } from "./DiarioNew";
import { ADVICE, DAY, DIARY, ENTRY, fakeActions, FOOD, STATE_IDS, STATE_LABEL, TEXT, UNREAD, type StateId } from "./fixtures";
import { FoodSheetNew } from "./FoodSheetNew";
import { MEALS, type MealKey } from "./model";
import { PastoNew } from "./PastoNew";
import s from "./fixture.module.css";

const BASE = "/dev/screens/cibo-nuovo";

export function CiboFixture() {
  return (
    <Suspense>
      <Fixture />
    </Suspense>
  );
}

/** ?stato=…, ?pasto=…, ?theme=…, ?solo=1 (senza i selettori, per il confronto). */
function Fixture() {
  useScreenReady(true);
  const router = useRouter();
  const params = useSearchParams();
  const { theme, setPref } = useTheme();
  const asked = params.get("stato") as StateId | null;
  const state: StateId = asked && STATE_IDS.includes(asked) ? asked : "vuoto";
  const meal = MEALS.find((m) => m.value === params.get("pasto"))?.value;
  const solo = params.get("solo") === "1";

  const href = (next: StateId) => {
    const q = new URLSearchParams(params.toString());
    q.set("stato", next);
    q.delete("theme");
    return `${BASE}?${q}`;
  };

  return (
    <>
      {!solo && (
        <div className={s.picker}>
          <label>
            <span className="t-lbl">Stato</span>
            <select value={state} onChange={(e) => router.replace(href(e.target.value as StateId))} data-track="cibo-nuovo.stato">
              {STATE_IDS.map((id) => (
                <option key={id} value={id}>
                  {STATE_LABEL[id]}
                </option>
              ))}
            </select>
          </label>
          <Segmented label="Tema" value={theme} onChange={(t: Theme) => setPref(t)} options={THEMES.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))} track="cibo-nuovo.tema" className={s.theme} />
          <Button href={`${BASE}/confronto`} variant="ghost" inline data-track="cibo-nuovo.confronto">
            Prima e dopo
          </Button>
        </div>
      )}
      <Screen key={`${state}-${meal}`} state={state} meal={meal} href={href} />
    </>
  );
}

function Screen({ state, meal, href }: { state: StateId; meal?: MealKey; href: (s: StateId) => string }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  if (state === "diario" || state === "diario-attesa" || state === "diario-errore") {
    return <DiarioNew back={href("vuoto")} addHref={href("vuoto")} vm={{ ...DIARY, rows: DIARY.rows.map((r) => (r.href ? { ...r, href: href("vuoto") } : r)), loading: state === "diario-attesa", error: state === "diario-errore" }} />;
  }
  if (state === "foglio") {
    return (
      <>
        <div className={s.behind}>
          <Button onClick={() => setOpen(true)} data-track="cibo-nuovo.apri-foglio">
            Apri «Cibo di oggi»
          </Button>
        </div>
        <FoodSheetNew open={open} onClose={() => setOpen(false)} meal={meal ?? "colazione"} advice={ADVICE} rows={FOOD} loading={false} error={false} addHref={href("vuoto")} diaryHref={href("diario")} />
      </>
    );
  }
  const entry = state === "stima" || state === "errore-salva" || state === "salvato" ? ENTRY : state === "non-riuscita" ? UNREAD : null;
  return (
    <PastoNew
      initialMeal={meal ?? "pranzo"}
      initialEntry={entry}
      initialText={state === "attesa" || state === "errore-stima" ? TEXT : undefined}
      initialBusy={state === "attesa" ? "estimate" : null}
      initialError={state === "errore-stima" ? "Non sono riuscito a stimare il pasto. Controlla la connessione e riprova." : state === "errore-salva" ? "Non sono riuscito a salvare. Riprova." : null}
      initialSaved={state === "salvato"}
      day={DAY}
      actions={fakeActions(state)}
      onSaved={() => router.push(href("diario"))}
      back={href("vuoto")}
    />
  );
}
