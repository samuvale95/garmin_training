"use client";

import { Card, Icon, Row, ScreenHeader, Segmented } from "@/components/v2";
import { useAthleteLevel, useSetAdaptationMode } from "@/lib/queries";
import type { AthleteLevel, LevelCriterion } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel, LoadError, LoadingCards } from "./parts";
import s from "./profile.module.css";

type ModeValue = "livello" | "automatico" | "proposta";

/** Livello (mock-up `livello_set`): the level computed from the history (1-3, never
 * chosen, never goes down) and how the plan adapts. The ring shows how much of the next
 * level's criteria is already met. */
export function LivelloView({ back = "/settings" }: { back?: string }) {
  const level = useAthleteLevel();
  useScreenReady(!level.isPending);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Livello" back={back} />
      {level.isPending ? (
        <LoadingCards count={2} height={140} />
      ) : level.isError ? (
        <LoadError title="Non riesco a calcolare il tuo livello" onRetry={() => level.refetch()} track="level" />
      ) : (
        <LevelBody level={level.data} />
      )}
    </div>
  );
}

/** The names the server gives the three levels (`LEVEL_NAMES`): a level is named, not numbered. */
const LEVEL_NAMES = ["Abitudine", "Struttura", "Atleta"];
const levelName = (level: number) => LEVEL_NAMES[level - 1];

function LevelBody({ level }: { level: AthleteLevel }) {
  const criteria = level.next.length ? level.next : level.current;
  const met = criteria.filter((c) => c.met).length;
  const pct = level.next.length ? (criteria.length ? met / criteria.length : 0) : 1;
  const caption = level.next.length
    ? `${levelName(level.level)}, ${level.level}º di 3 livelli. Per arrivare ${level.level === 2 ? "ad" : "a"} ${levelName(level.level + 1)}: ${met} di ${criteria.length} fatti.`
    : "Atleta, il più alto dei 3 livelli.";

  return (
    <>
      <div className={s.ringWrap}>
        <Ring pct={pct} value={String(level.level)} label={level.level_name} />
        <p className={s.ringCaption}>{caption}</p>
      </div>

      {level.state !== "attivo" && (
        <Card variant="warn">
          <CardLabel>{level.state === "pausa" ? "In pausa" : "In ripresa"}</CardLabel>
          <p className={s.note}>
            {level.state === "pausa" ? "Nelle ultime quattro settimane le corse sono state poche." : "Stai riprendendo dopo una pausa."}
            {level.effective_level < level.level && ` Per qualche settimana carichi e avvisi sono quelli di ${levelName(level.effective_level)}.`}
          </p>
        </Card>
      )}

      <AdaptationCard level={level} />

      <Card variant="flat">
        <div className={s.critHead}>
          <CardLabel>{level.next.length ? `Verso ${levelName(level.level + 1)}` : "Cosa ti tiene qui"}</CardLabel>
        </div>
        {criteria.map((c) => (
          <Criterion key={c.key} criterion={c} />
        ))}
      </Card>
      <p className={s.foot}>Il livello si calcola dalle tue corse e non scende: dopo una pausa resti dove sei arrivato.</p>
    </>
  );
}

function Criterion({ criterion }: { criterion: LevelCriterion }) {
  const value = criterion.unit ? `${Math.round(criterion.measured)} / ${Math.round(criterion.required)}` : criterion.met ? "sì" : "no";
  return (
    <Row
      leading={
        <span className={s.crit} data-met={criterion.met || undefined}>
          <Icon name={criterion.met ? "check" : "close"} size={14} label={criterion.met ? "Fatto" : "Non ancora"} />
        </span>
      }
      label={criterion.label}
      value={<span className={s.critValue}>{value}</span>}
    />
  );
}

const MODE_HINT: Record<ModeValue, string> = {
  livello: "Come il tuo livello: ",
  automatico: "Automatico: cambio io, con un annulla.",
  proposta: "Proposta: ti chiedo prima, decidi tu ogni volta.",
};

function AdaptationCard({ level }: { level: AthleteLevel }) {
  const setMode = useSetAdaptationMode();
  const value: ModeValue = setMode.isPending && setMode.variables !== undefined ? (setMode.variables ?? "livello") : level.adaptation_mode_is_default ? "livello" : level.adaptation_mode;
  const hint = value === "livello" ? `${MODE_HINT.livello}${level.adaptation_mode === "automatico" ? "ora cambio io, con un annulla." : "ora ti chiedo prima."}` : MODE_HINT[value];
  return (
    <Card>
      <CardLabel>Quando il piano si adatta</CardLabel>
      <Segmented<ModeValue>
        label="Quando il piano si adatta"
        options={[
          { value: "livello", label: "Come il livello" },
          { value: "automatico", label: "Automatico" },
          { value: "proposta", label: "Proposta" },
        ]}
        value={value}
        onChange={(v) => setMode.mutate(v === "livello" ? null : v)}
        track="level.mode"
        className={s.seg4}
      />
      <p className={s.note}>{hint} Dopo un dolore, una seduta saltata o una notte storta. Le sedute che hai cambiato tu non le tocco.</p>
      {setMode.isError && (
        <p className={s.alert} role="alert">
          Non sono riuscito a salvare. Riprova.
        </p>
      )}
    </Card>
  );
}

function Ring({ pct, value, label }: { pct: number; value: string; label: string }) {
  const size = 120;
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className={s.ring} role="img" aria-label={`Livello ${value}, ${label}`}>
      <svg width={size} height={size} aria-hidden="true">
        <circle className={s.ringTrack} cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        {pct > 0 && <circle className={s.ringValue} cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, pct))} />}
      </svg>
      <div className={s.ringText} aria-hidden="true">
        <div>
          <b>{value}</b>
          <span className="t-lbl">{label}</span>
        </div>
      </div>
    </div>
  );
}
