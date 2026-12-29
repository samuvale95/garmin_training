"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/v2";
import { DiarioScreen, PastoScreen } from "@/components/v2/oggi/Cibo";
import { FoodSheet } from "@/components/v2/oggi/Sheets";
import { useScreenReady } from "@/lib/useScreenReady";
import { ADVICE, DIARY, ENTRY, fakeActions, FOOD, STATE_IDS, UNREAD, type StateId } from "../fixtures";
import { MEALS } from "../model";
import s from "../fixture.module.css";

/** I componenti di oggi con gli stessi dati della proposta. */
export function PrimaFixture() {
  return (
    <Suspense>
      <Fixture />
    </Suspense>
  );
}

function Fixture() {
  useScreenReady(true);
  const params = useSearchParams();
  const asked = params.get("stato") as StateId | null;
  const state: StateId = asked && STATE_IDS.includes(asked) ? asked : "vuoto";
  return <Screen key={state} state={state} />;
}

function Screen({ state }: { state: StateId }) {
  const [open, setOpen] = useState(true);
  if (state === "diario") return <DiarioScreen vm={DIARY} />;
  if (state === "foglio") {
    return (
      <>
        <div className={s.behind}>
          <Button onClick={() => setOpen(true)}>Apri «Cibo di oggi»</Button>
        </div>
        <FoodSheet open={open} onClose={() => setOpen(false)} advice={ADVICE} rows={FOOD} loading={false} error={false} />
      </>
    );
  }
  return <PastoScreen meals={MEALS} initialMeal="pranzo" initialEntry={state === "stima" ? ENTRY : state === "non-riuscita" ? UNREAD : null} actions={fakeActions(state)} onSaved={() => undefined} />;
}
