"use client";

import { useState, type FormEvent } from "react";
import { Button, Card, Field, ScreenHeader, Skeleton, useToast } from "@/components/v2";
import { confirm as hapticConfirm, warn as hapticWarn } from "@/lib/haptics";
import { useFuelWeight } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel } from "./parts";
import { formatDay, formatNumber } from "./format";
import s from "./profile.module.css";

/** Peso (mock-up `peso`): the weight the food targets use. From the watch (scale or
 * profile) or typed here; the typed one wins until it is removed (store `manualWeight`,
 * read by every nutrition call). */
export function PesoView() {
  const weight = useFuelWeight();
  const { metrics, kg: effective, source: from } = weight;
  useScreenReady(!metrics.isPending);
  const manual = usePassoStore((st) => st.manualWeight);
  const setManual = usePassoStore((st) => st.setManualWeight);
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const source =
    from === "typed"
      ? "Scritto da te. Ignoro quello dell'orologio finché non lo cancelli."
      : from === "watch"
        ? metrics.data?.source === "scale"
          ? `Dalla bilancia collegata all'orologio${metrics.data.measured_on ? `, ${formatDay(metrics.data.measured_on)}` : ""}. Se lo scrivi tu, vince il tuo.`
          : "Dal profilo dell'orologio. Se lo scrivi tu, ignoro quello dell'orologio finché non lo cancelli."
        : from === "profile"
          ? "Dai tuoi dati personali: l'orologio non me lo passa. Se lo scrivi qui, vince questo."
          : "L'orologio non me lo passa. Senza, uso 70 kg di riferimento.";

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const n = Number(draft.trim().replace(",", "."));
    if (!draft.trim() || !Number.isFinite(n) || n < 25 || n > 300) {
      setError("Scrivi un peso tra 25 e 300 kg");
      hapticWarn(e.currentTarget);
      return;
    }
    setError(null);
    setManual(Math.round(n * 10) / 10);
    setDraft("");
    hapticConfirm(e.currentTarget.querySelector("button[type=submit]"));
    toast.show("Peso salvato.");
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Peso" back="/profile/dati" />
      <div className={s.huge} aria-live="polite">
        {metrics.isPending && !manual ? (
          <Skeleton width={120} height={60} />
        ) : effective != null ? (
          <>
            {formatNumber(effective, effective % 1 ? 1 : 0)}
            <small>kg</small>
          </>
        ) : (
          <>
            —<small>kg</small>
          </>
        )}
      </div>
      <p className={s.foot}>
        {source}
      </p>

      <form className={s.form} onSubmit={onSubmit} noValidate>
        <Field label="Il tuo peso" unit="kg" inputMode="decimal" placeholder={effective != null ? formatNumber(effective, 1) : "70,0"} value={draft} onChange={(e) => setDraft(e.target.value)} error={error} />
        <div className={s.formActions}>
          <Button type="submit" variant="secondary" data-track="weight.save">
            Salva il peso
          </Button>
          {manual && (
            <Button variant="ghost" onClick={() => setManual(null)} data-track="weight.clear">
              Torna al peso dell&apos;orologio
            </Button>
          )}
        </div>
      </form>

      <Card>
        <CardLabel>A cosa serve</CardLabel>
        <p className={s.note}>Calcolare i grammi di carboidrati e proteine nei giorni di corsa. Non lo confronto con niente e non lo metto in un grafico.</p>
      </Card>
    </div>
  );
}
