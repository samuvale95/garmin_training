"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ChipGroup, Segmented, Sheet, Skeleton } from "@/components/v2";
import { aiCredit, creditSentence } from "@/components/v2/piano/AiRequest";
import { tick } from "@/lib/haptics";
import { useProgramDraft } from "@/lib/programDrafts";
import { useAthleteLevel, useCredits } from "@/lib/queries";
import type { AthleteLevel } from "@/lib/types";
import { OnboardingFrame, stepLabel } from "./OnboardingFrame";
import { DAY_LETTERS, DAY_NAMES, goalKey, useOnboarding, type WeekdayTime } from "./onboardingStore";
import s from "./onboarding.module.css";

const TIMES: readonly { value: WeekdayTime; label: string }[] = [
  { value: "45", label: "45′" },
  { value: "60", label: "60′" },
  { value: "75", label: "75′+" },
];

const LONG = [
  { value: "5", label: "Sabato" },
  { value: "6", label: "Domenica" },
] as const;

/** Mock-up `livello` (Passo 5 di 5): available days, long-run day, weekday time, and
 * the level computed from the runs (GET /profile/level, the same data as
 * Impostazioni › Livello). Saved as the planning constraints when the plan is made. */
export function AvailabilityStep({ level: fixtureLevel }: { level?: AthleteLevel | null }) {
  const router = useRouter();
  const a = useOnboarding();
  const { reach } = a;
  useEffect(() => reach("livello"), [reach]);
  const levelQuery = useAthleteLevel();
  const level = fixtureLevel !== undefined ? fixtureLevel : levelQuery.data ?? null;
  const levelPending = fixtureLevel === undefined && levelQuery.isPending;

  const credits = useCredits();
  const credit = aiCredit(credits.data, "program");
  const previous = useProgramDraft(a.draftId ?? "").data;
  // A plan already prepared for these answers is picked up again: no new credit.
  const prepared = !!previous && previous.status !== "failed" && (previous.goal_id ?? null) === (goalKey(a) === a.goalKey ? a.goalId : null);
  const [confirm, setConfirm] = useState(false);
  const generate = () => {
    a.remember({ creditOk: true });
    a.reach("generazione");
    router.push("/onboarding/generazione");
  };

  const toggle = (d: number) => {
    tick();
    if (a.days.includes(d)) {
      if (a.days.length === 1) return;
      a.set({ days: a.days.filter((x) => x !== d) });
    } else a.set({ days: [...a.days, d].sort() });
  };

  return (
    <OnboardingFrame
      track="onboarding.livello"
      sub={stepLabel(5)}
      back="/onboarding/obiettivo"
      title="Quando puoi correre?"
      foot={
        <Button data-track="onboarding.livello.create" onClick={() => (prepared ? generate() : setConfirm(true))}>
          {prepared ? "Riprendi il mio piano" : "Crea il mio piano"}
        </Button>
      }
    >
      <div className={s.days} role="group" aria-label="Giorni in cui puoi correre">
        {DAY_LETTERS.map((letter, i) => (
          <button key={i} type="button" className={s.day} aria-pressed={a.days.includes(i)} aria-label={DAY_NAMES[i]} data-track={`onboarding.livello.day.${i}`} onClick={() => toggle(i)}>
            {letter}
          </button>
        ))}
      </div>

      <h2 className={`t-lbl ${s.label}`}>Lungo</h2>
      <ChipGroup
        label="Giorno del lungo"
        options={LONG}
        value={String(a.longDay) as "5" | "6"}
        onChange={(v) => {
          const day = Number(v) as 5 | 6;
          a.set({ longDay: day, days: a.days.includes(day) ? a.days : [...a.days, day].sort() });
        }}
        track="onboarding.livello.long"
      />

      <h2 className={`t-lbl ${s.label}`}>Tempo nei giorni feriali</h2>
      <Segmented label="Tempo nei giorni feriali" options={TIMES} value={a.weekdayTime} onChange={(v) => a.set({ weekdayTime: v })} track="onboarding.livello.time" />

      <Card inset className={s.cardGap}>
        <div className="t-lbl">Il tuo livello</div>
        {levelPending ? (
          <div className={s.levelRow}>
            <Skeleton width={52} height={52} radius={26} />
            <div style={{ flex: 1 }}>
              <Skeleton width="50%" height={14} />
              <Skeleton width="80%" height={12} style={{ marginTop: 8 }} />
            </div>
          </div>
        ) : level ? (
          <div className={s.levelRow}>
            <LevelRing level={level.level} />
            <div>
              <b>{level.level_name.charAt(0).toUpperCase() + level.level_name.slice(1)}</b>
              <p>{level.level_meaning}</p>
            </div>
          </div>
        ) : (
          <p className={s.lead} style={{ marginTop: 8 }}>
            Lo calcolo dalle tue corse appena l&apos;orologio le ha passate.
          </p>
        )}
      </Card>

      <Sheet open={confirm} onClose={() => setConfirm(false)} title="Creo il piano con l'AI?" track="onboarding-credit">
        <p className={s.lead}>{credit ? creditSentence(credit) : credits.isError ? "Non riesco a leggere i crediti rimasti: la creazione ne usa uno." : "Controllo i crediti…"}</p>
        <p className={s.lead}>Prepara una bozza da rivedere: nel calendario non cambia nulla finché non la attivi.</p>
        <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
          {credit?.left === 0 ? (
            <Button href="/onboarding" data-track="onboarding.livello.other">
              Scegli un altro modo
            </Button>
          ) : (
            <Button onClick={generate} disabled={credits.isPending} disabledReason="in_caricamento" data-track="onboarding.livello.confirm">
              {credit?.left === null ? "Crea il piano" : "Usa 1 credito e crea il piano"}
            </Button>
          )}
          <Button variant="ghost" onClick={() => setConfirm(false)} data-track="onboarding.livello.cancel">
            Annulla
          </Button>
        </div>
      </Sheet>
    </OnboardingFrame>
  );
}

/** Level 1–3 as a ring (mock-up `ring()`): the arc is the level out of three, a real
 * fraction, never a score. */
function LevelRing({ level }: { level: number }) {
  const size = 52;
  const stroke = 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className={s.ring} role="img" aria-label={`Livello ${level} di 3`}>
      <svg width={size} height={size} aria-hidden="true">
        <circle className={s.ringTrack} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
        <circle className={s.ringValue} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeDasharray={c} strokeDashoffset={c * (1 - level / 3)} />
      </svg>
      <span aria-hidden="true">{level}</span>
    </span>
  );
}
