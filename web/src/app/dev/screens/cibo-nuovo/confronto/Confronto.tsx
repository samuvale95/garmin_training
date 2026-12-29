"use client";

import { Suspense, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { ChipGroup, Segmented } from "@/components/v2";
import { THEMES, useTheme, type Theme } from "@/lib/theme";
import { useScreenReady } from "@/lib/useScreenReady";
import { STATE_LABEL, type StateId } from "../fixtures";
import s from "./confronto.module.css";

const NARROW = "(max-width: 899px)";
const subscribe = (cb: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", cb);
  return () => query.removeEventListener("change", cb);
};

/** Gli stati che esistono in entrambe le versioni. */
const SHARED: readonly StateId[] = ["vuoto", "stima", "non-riuscita", "foglio", "diario"];

type Side = "prima" | "dopo";
const SRC: Record<Side, (state: StateId, theme: Theme) => string> = {
  prima: (state, theme) => `/dev/screens/cibo-nuovo/prima?stato=${state}&theme=${theme}`,
  dopo: (state, theme) => `/dev/screens/cibo-nuovo?stato=${state}&theme=${theme}&solo=1`,
};
const TITLE: Record<Side, string> = { prima: "Prima", dopo: "Dopo" };

export function Confronto() {
  return (
    <Suspense>
      <View />
    </Suspense>
  );
}

function View() {
  useScreenReady(true);
  const params = useSearchParams();
  const { theme, setPref } = useTheme();
  const asked = params.get("stato") as StateId | null;
  const [state, setState] = useState<StateId>(asked && SHARED.includes(asked) ? asked : "stima");
  const [side, setSide] = useState<Side>("dopo");
  const narrow = useSyncExternalStore(subscribe, () => window.matchMedia(NARROW).matches, () => false);
  // Sul server il tema non è noto: i riquadri si caricano dopo, una volta sola.
  const client = useSyncExternalStore(subscribe, () => true, () => false);
  const sides: Side[] = narrow ? [side] : ["prima", "dopo"];

  return (
    <div className={s.root}>
      <h1 className="t-disp">Cibo, prima e dopo</h1>
      <div className={s.controls}>
        <ChipGroup label="Stato" value={state} onChange={setState} options={SHARED.map((value) => ({ value, label: STATE_LABEL[value] }))} track="confronto.stato" />
        <Segmented label="Tema" value={theme} onChange={(t: Theme) => setPref(t)} options={THEMES.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))} track="confronto.tema" className={s.switch} />
        {narrow && <Segmented label="Versione" value={side} onChange={setSide} options={[{ value: "prima", label: "Prima" }, { value: "dopo", label: "Dopo" }]} track="confronto.versione" className={s.switch} />}
      </div>
      <div className={s.frames}>
        {client &&
          sides.map((key) => (
            <figure key={key}>
              <figcaption className="t-lbl">{TITLE[key]}</figcaption>
              <iframe key={`${state}-${theme}`} title={`${TITLE[key]}: ${STATE_LABEL[state]}`} src={SRC[key](state, theme)} />
            </figure>
          ))}
      </div>
    </div>
  );
}
