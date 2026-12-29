"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/v2/Button";
import { Icon, type IconName } from "@/components/v2/Icon";
import { dis } from "@/lib/disabled";
import {
  CYCLE_DAYS, FORMS, FORM_ORDER, ITEMS, MOODS, NEED_LOW, STAGES, WAKE_GOOD_DAYS, moodOf, newGame, runPath, stageOf,
  type Action, type Game, type ItemId, type Mood, type Needs,
} from "./fiato-model";
import { FiatoPicture, FiatoStage } from "./FiatoStage";
import type { Look } from "./fiato-webgl";
import s from "./fiato.module.css";

/** I piccoli si inquadrano più da vicino, senza annullare la crescita. */
const ZOOM = [1.38, 1.26, 1.12, 1.02];

export function lookOf(game: Game, extra: Partial<Look> = {}): Look {
  const { energy, rest, belly } = game.needs;
  return {
    mood: moodOf(game), stage: stageOf(game), form: null, items: game.equipped,
    vitality: game.lethargy ? 0.15 : (energy + rest + belly) / 300,
    zoom: ZOOM[stageOf(game) - 1],
    ...extra,
  };
}

/** La moneta: un soffio di vento. */
export function Puff({ size = 18 }: { size?: number }) {
  return (
    <svg className={s.puff} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" />
      <path d="M5.5 9.5h8.2a2.4 2.4 0 1 0-2.3-3.1M5.5 13h11.4a2.4 2.4 0 1 1-2.3 3.1M5.5 16.5h4.2" />
    </svg>
  );
}

const NEEDS: { key: keyof Needs; label: string; source: string; icon: IconName; words: [string, string, string] }[] = [
  { key: "energy", label: "Energia", source: "dal piano", icon: "shoe", words: ["Carico", "Va bene", "Si annoia"] },
  { key: "rest", label: "Riposo", source: "dai riposi", icon: "moon", words: ["Riposato", "Un po’ stanco", "Sfinito"] },
  { key: "belly", label: "Pancia", source: "dai pasti", icon: "food", words: ["Sazio", "Appetito", "Ha fame"] },
];

export function NeedBars({ needs, compact = false }: { needs: Needs; compact?: boolean }) {
  return (
    <ul className={s.needs} data-compact={compact || undefined}>
      {NEEDS.map(({ key, label, source, icon, words }) => {
        const value = Math.round(needs[key]);
        const level = value >= 60 ? 0 : value >= NEED_LOW ? 1 : 2;
        return (
          <li key={key} data-need={key} data-level={level}>
            <span className={s.needName}>{!compact && <Icon name={icon} size={16} />}{label}</span>
            <span className={s.meter} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={words[level]}>
              <span style={{ width: `${Math.max(4, value)}%` }} />
            </span>
            <strong>{words[level]}</strong>
            {!compact && <small>{source}</small>}
          </li>
        );
      })}
    </ul>
  );
}

export function CycleCard({ game }: { game: Game }) {
  const stage = stageOf(game);
  const status = game.pause ? "In pausa: Fiato è protetto"
    : game.lethargy ? `Crescita ferma · risveglio ${game.lethargy.good} di ${WAKE_GOOD_DAYS}`
      : `Trasformazione tra ${CYCLE_DAYS - game.cycleDay} giorni`;
  return (
    <section className={`${s.card} ${s.cycle}`} aria-labelledby="fiato-cycle-title">
      <div className={s.cardHead}>
        <h2 className="t-disp" id="fiato-cycle-title">Settimana {stage} di 4</h2>
        <span>Ciclo {game.cycle}</span>
      </div>
      <ol className={s.stages}>
        {STAGES.map((name, index) => {
          const filled = Math.max(0, Math.min(1, (game.cycleDay - index * 7) / 7));
          return (
            <li key={name} aria-current={index === stage - 1 ? "step" : undefined}>
              <span><span style={{ width: `${filled * 100}%` }} /></span>
              {name}
            </li>
          );
        })}
      </ol>
      <p className={s.fine}>{status}</p>
    </section>
  );
}

export function Shop({ game, shown, act }: { game: Game; shown: number; act: (action: Action, element: HTMLElement) => void }) {
  return (
    <section className={s.card} aria-labelledby="fiato-shop-title">
      <div className={s.cardHead}>
        <h2 className="t-disp" id="fiato-shop-title">Oggetti</h2>
        <span>{game.owned.length} di {ITEMS.length} tuoi</span>
      </div>
      <ul className={s.shop}>
        {ITEMS.map((item) => {
          const owned = game.owned.includes(item.id);
          const on = game.equipped.includes(item.id);
          const missing = item.price === null ? null : item.price - shown;
          const blocked = !owned && (missing === null || missing > 0);
          return (
            <li key={item.id} data-owned={owned} data-on={on}>
              <ItemPicture id={item.id} />
              <b>{item.label}</b>
              <button type="button" data-track={`fiato.oggetto.${item.id}`} aria-pressed={owned ? on : undefined}
                {...dis(blocked, "fiato_insufficiente")}
                onClick={(event) => {
                  if (blocked) return;
                  act({ type: owned ? "toggle" : "buy", item: item.id }, event.currentTarget);
                }}>
                {owned ? (on ? "Togli" : "Usa") : item.price === null ? "Solo nei pacchi" : (
                  <><Puff size={14} /> {item.price}<span className={s.srOnly}> fiato, compra</span></>
                )}
              </button>
              <small>{owned ? (on ? "In uso" : "Nel cassetto") : missing === null ? "Settimana perfetta" : missing > 0 ? `Mancano ${missing}` : "Puoi prenderlo"}</small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ItemPicture({ id }: { id: ItemId }) {
  return <FiatoPicture look={{ mood: "sveglio", stage: 1, form: null, items: [], vitality: 1, only: id }} className={s.itemPicture} />;
}

export function Collection({ game, peek, setPeek }: { game: Game; peek: boolean; setPeek: (value: boolean) => void }) {
  const found = FORM_ORDER.filter((form) => game.collection[form]).length;
  return (
    <section className={s.card} aria-labelledby="fiato-collection-title">
      <div className={s.cardHead}>
        <h2 className="t-disp" id="fiato-collection-title">Collezione</h2>
        <span>{found} di {FORM_ORDER.length} forme</span>
      </div>
      <ul className={s.collection}>
        {FORM_ORDER.map((form) => {
          const times = game.collection[form] ?? 0;
          const visible = times > 0 || peek;
          return (
            <li key={form} data-found={times > 0} data-form={form}>
              <FiatoPicture look={{ mood: "contento", stage: 4, form, items: [], vitality: 1 }}
                alt={visible ? FORMS[form].name : "Sagoma di una forma da scoprire"} className={visible ? undefined : s.silhouette} />
              <b>{visible ? FORMS[form].name : "???"}</b>
              <em>{FORMS[form].rarity}{times > 1 ? ` · ×${times}` : ""}</em>
              <small>{times > 0 ? FORMS[form].story : FORMS[form].hint}</small>
            </li>
          );
        })}
      </ul>
      <button type="button" className={s.textButton} aria-pressed={peek} data-track="fiato.collezione.sbircia" onClick={() => setPeek(!peek)}>
        {peek ? "Nascondi le forme" : "Solo per la prova: mostra tutte le forme"}
      </button>
    </section>
  );
}

export function Reveal({ game, onClose }: { game: Game; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reveal = game.reveal;
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  if (!reveal) return null;
  const { form, total } = reveal;
  const info = FORMS[form];
  return (
    <dialog ref={dialog} className={s.reveal} aria-labelledby="fiato-reveal-title" onClose={onClose}>
      <span className="t-lbl">Fine del ciclo {reveal.cycle}</span>
      <h2 className="t-disp" id="fiato-reveal-title">È diventato {info.name}!</h2>
      <figure className={s.photo} data-form={form}>
        <FiatoPicture look={{ mood: "festa", stage: 4, form, items: [], vitality: 1 }} alt={`Foto di Fiato ${info.name}`} />
        <figcaption>{info.name} · {info.rarity}</figcaption>
      </figure>
      <p>{info.story}</p>
      <dl className={s.tally}>
        <div><dt>Sedute</dt><dd>{total.done}/{total.planned}</dd></div>
        <div><dt>Riposi</dt><dd>{total.rested}/{total.restDays}</dd></div>
        <div><dt>Giorni con pasto</dt><dd>{total.mealDays}/{total.days}</dd></div>
      </dl>
      <Button data-track="fiato.rivelazione.chiudi" onClick={() => dialog.current?.close()}>Accogli il nuovo cucciolo</Button>
    </dialog>
  );
}

const sheetLook = (extra: Partial<Look>): Look => ({ mood: "sveglio", stage: 3, form: null, items: [], vitality: 1, ...extra });

/** `?foglio=stadi|forme|stati`: i disegni affiancati, per giudicarli. */
export function Sheet({ kind }: { kind: "stadi" | "forme" | "stati" }) {
  const cells: [string, Look, string?][] = kind === "stadi"
    ? [
      ...STAGES.map((name, i): [string, Look] => [`${i + 1}. ${name}`, sheetLook({ stage: i + 1 })]),
      ...STAGES.map((name, i): [string, Look] => [`${name}, trascurato`, sheetLook({ stage: i + 1, mood: "affamato", vitality: 0.1 })]),
    ]
    : kind === "forme"
      ? [
        ...FORM_ORDER.map((form): [string, Look] => [`${FORMS[form].name} · ${FORMS[form].rarity}`, sheetLook({ stage: 4, form, mood: "contento" })]),
        ["Senza forma (stadio 4)", sheetLook({ stage: 4, mood: "contento" })],
        ...FORM_ORDER.map((form): [string, Look, string] => [`Sagoma ${FORMS[form].name}`, sheetLook({ stage: 4, form, mood: "contento" }), s.silhouette]),
      ]
      : (Object.keys(MOODS) as Mood[]).map((mood): [string, Look] => [MOODS[mood].title, sheetLook({ mood })]);
  return (
    <ul className={s.sheet} data-sheet={kind}>
      {cells.map(([name, look, className]) => (
        <li key={name}><FiatoPicture look={look} alt={name} className={className} /><span>{name}</span></li>
      ))}
    </ul>
  );
}

export function Compare() {
  const paths = useMemo(() => ({ curato: runPath("curato", newGame()), trascurato: runPath("trascurato", newGame()) }), []);
  const length = Math.max(paths.curato.length, paths.trascurato.length);
  const [index, setIndex] = useState(19);
  return (
    <section className={s.compare} aria-labelledby="fiato-compare-title">
      <header>
        <h1 className="t-disp" id="fiato-compare-title">Curato e trascurato</h1>
        <p>Lo stesso Fiato, con cure diverse.</p>
      </header>
      <label className={s.slider}>
        <span>Giorno {index + 1} di {length}</span>
        <input type="range" min={0} max={length - 1} value={index} data-track="fiato.confronto.giorno" onChange={(event) => setIndex(Number(event.target.value))} />
      </label>
      <div className={s.pair}>
        {(["curato", "trascurato"] as const).map((path) => {
          const frames = paths[path];
          const game = frames[Math.min(index, frames.length - 1)].game;
          const form = index >= frames.length - 1 ? game.reveal?.form ?? null : null;
          const look = lookOf(game, form ? { form, stage: 4, mood: "contento", vitality: 1, items: [], zoom: 1 } : { items: [], zoom: 1 });
          return (
            <article key={path} className={s.card} data-path={path}>
              <h2 className="t-disp">{path === "curato" ? "Curato" : "Trascurato"}</h2>
              <p className={s.fine}>{form ? `Diventa ${FORMS[form].name}` : `${STAGES[look.stage - 1]} · ${MOODS[look.mood].title}`}</p>
              <FiatoStage look={look} />
              <NeedBars needs={game.needs} compact />
            </article>
          );
        })}
      </div>
    </section>
  );
}
