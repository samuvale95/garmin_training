"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Button } from "@/components/v2/Button";
import { Icon, type IconName } from "@/components/v2/Icon";
import { ProfileAvatar } from "@/components/v2/ProfileAvatar";
import { RunnerAnim } from "@/components/v2/RunnerAnim";
import { dis } from "@/lib/disabled";
import { useScreenReady } from "@/lib/useScreenReady";
import {
  ITEMS, MOODS, PATHS, STAGES, WAKE_GOOD_DAYS, WEEKDAYS, demoGame, isTrainingDay, moodOf, newCycle, newGame, runPath, stageOf, step,
  type Action, type Game, type Mood, type PathId,
} from "./fiato-model";
import { Collection, Compare, CycleCard, NeedBars, Puff, Reveal, Sheet, Shop, lookOf } from "./FiatoPanels";
import { FiatoPicture, FiatoStage } from "./FiatoStage";
import s from "./fiato.module.css";

type Scene = "casa" | "oggi" | "pasto" | "seduta" | "confronto";

const SCENES: [Scene, string][] = [["casa", "Casa"], ["oggi", "Oggi"], ["pasto", "Pasto"], ["seduta", "Seduta"], ["confronto", "Confronto"]];

const DAY_ACTIONS: { id: "meal" | "train" | "rest" | "checkin"; label: string; icon: IconName }[] = [
  { id: "meal", label: "Pasto", icon: "food" },
  { id: "train", label: "Seduta", icon: "shoe" },
  { id: "rest", label: "Riposo", icon: "moon" },
  { id: "checkin", label: "Check-in", icon: "check" },
];

const PATH_DURATION = 8000;

type Flight = { id: number; amount: number; x: number; y: number; dx: number; dy: number };
type Beat = { mood: Mood; text: string | null };

const noSubscription = () => () => {};
const readSheet = () => new URLSearchParams(window.location.search).get("foglio");

export function FiatoPrototype() {
  useScreenReady(true);
  const sheet = useSyncExternalStore(noSubscription, readSheet, () => null);
  const [scene, setScene] = useState<Scene>("casa");
  const [game, setGame] = useState<Game>(demoGame);
  const [beat, setBeat] = useState<Beat | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [playing, setPlaying] = useState<{ path: PathId; day: number; of: number } | null>(null);
  const [more, setMore] = useState(false);
  const [peek, setPeek] = useState(false);
  const current = useRef(game);
  const timers = useRef<number[]>([]);
  const wallet = useRef<HTMLDivElement>(null);
  const flightId = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);

  const commit = useCallback((next: Game) => {
    current.current = next;
    setGame(next);
  }, []);

  const stopTimers = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
    setBeat(null);
    setPlaying(null);
  }, []);

  const later = (ms: number, run: () => void) => { timers.current.push(window.setTimeout(run, ms)); };

  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  useEffect(() => {
    if (scene === "casa" && moveFocus.current) {
      heading.current?.focus();
      moveFocus.current = false;
    }
  }, [scene]);

  /** I numeri partono dal gesto e arrivano al contatore. */
  function fly(amounts: number[], origin: HTMLElement) {
    const target = wallet.current?.getBoundingClientRect();
    if (!target || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from = origin.getBoundingClientRect();
    const x = from.left + from.width / 2;
    const y = from.top + from.height / 2;
    setFlights((list) => [...list, ...amounts.map((amount, index) => ({
      id: ++flightId.current, amount, x: x + index * 34, y, dx: target.left + 24 - x - index * 34, dy: target.top + target.height / 2 - y,
    }))]);
  }

  function playMeal() {
    setBeat({ mood: "mangia", text: null });
    later(2000, () => setBeat(null));
  }

  function playWorkout() {
    setBeat({ mood: "corre", text: null });
    later(1200, () => setBeat({ mood: "festa", text: null }));
    later(3000, () => setBeat(null));
  }

  function act(action: Action, origin?: HTMLElement) {
    stopTimers();
    const before = current.current;
    const next = step(before, action);
    commit(next);

    const coins = next.events.flatMap((event) => (event.kind === "coins" ? [event.amount] : []));
    if (origin && coins.length) fly(coins, origin);

    const messages = next.events.flatMap((event) => {
      if (event.kind === "note") return [event.text];
      if (event.kind === "wake") return ["Fiato si è svegliato! Il ciclo riparte."];
      if (event.kind === "lethargy") return ["Fiato è andato in letargo."];
      if (event.kind === "pack") return ["Settimana perfetta: c’è un pacco per Fiato."];
      if (event.kind === "opened") {
        const item = ITEMS.find((entry) => entry.id === event.item);
        return [item ? `Nel pacco: ${item.label}!` : "Nel pacco: 25 fiato in più!"];
      }
      return [];
    });
    setNote(messages.at(-1) ?? null);

    const asleep = next.pause || next.lethargy;
    if (action.type === "meal" && !asleep) playMeal();
    if (action.type === "train" && !asleep && !next.today.over) playWorkout();
    if (action.type === "openPack" && before.packs > 0) {
      setBeat({ mood: "festa", text: messages.at(-1) ?? null });
      later(2600, () => setBeat(null));
    }
  }

  function reset(next: Game) {
    stopTimers();
    setNote(null);
    setFlights([]);
    commit(next);
  }

  function skipDays(days: number) {
    stopTimers();
    let next = current.current;
    const events: Game["events"] = [];
    for (let day = 0; day < days && !next.reveal; day++) {
      next = step(next, { type: "nextDay" });
      events.push(...next.events);
    }
    commit(next);
    setNote(events.some((event) => event.kind === "lethargy") ? "Fiato è andato in letargo." : null);
  }

  /** Quattro settimane in circa otto secondi. */
  function playPath(path: PathId) {
    stopTimers();
    setNote(null);
    setFlights([]);
    setMore(false);
    setScene("casa");
    window.scrollTo({ top: 0, behavior: "instant" });
    const start = newCycle(current.current);
    const frames = runPath(path, start);
    const interval = PATH_DURATION / frames.length;
    frames.forEach((frame, index) => {
      later(index * interval, () => {
        commit(frame.game);
        setPlaying(index === frames.length - 1 ? null : { path, day: index + 1, of: frames.length - 1 });
      });
    });
  }

  function show(next: Scene) {
    stopTimers();
    setNote(null);
    setMore(false);
    setScene(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  const inFlight = flights.reduce((sum, flight) => sum + flight.amount, 0);
  const shown = Math.max(0, game.fiato - inFlight);
  const mood = beat?.mood ?? moodOf(game);
  const look = lookOf(game, beat ? { mood: beat.mood } : {});
  const planned = isTrainingDay(game.day);
  const sleeping = game.lethargy && !beat ? ` Giorni buoni: ${game.lethargy.good} di ${WAKE_GOOD_DAYS}.` : "";
  const sentence = beat?.text ?? (beat ? MOODS[beat.mood].sentence : note ?? MOODS[mood].sentence + sleeping);
  const momentRecorded = scene === "pasto" ? game.today.meal : game.today.sessions > 0;
  const busy = beat !== null;

  if (sheet === "stadi" || sheet === "forme" || sheet === "stati") {
    return <div className={s.root}><div className={s.wrapper}><Sheet kind={sheet} /></div></div>;
  }

  return (
    <div className={s.root} data-scene={scene} data-day={game.day} data-cycle-day={game.cycleDay}>
      <div className={s.wrapper}>
        <nav className={s.nav} aria-label="Prove di Fiato">
          {SCENES.map(([id, title]) => (
            <button type="button" key={id} onClick={() => show(id)} aria-current={scene === id ? "page" : undefined} data-track={`fiato.prova.${id}`}>{title}</button>
          ))}
        </nav>

        {scene === "casa" && (
          <>
            <div className={s.house}>
              <section className={s.room} data-mood={mood} aria-labelledby="fiato-house-title">
                <header className={s.roomHead}>
                  <h1 id="fiato-house-title" ref={heading} tabIndex={-1} className={`t-disp ${s.title}`}>Fiato</h1>
                  <span>{STAGES[stageOf(game) - 1]} · {MOODS[mood].title}</span>
                </header>
                <p className={`t-ser ${s.sentence}`} role="status">{sentence}</p>
                <FiatoStage look={look} interactive />
                <p className={s.gesture}><span className={s.hoverHint}>Muovi il cursore o fai clic su Fiato.</span><span className={s.touchHint}>Sfiora Fiato o toccalo.</span></p>
              </section>

              <section className={`${s.card} ${s.needsCard}`} aria-label="I bisogni di Fiato"><NeedBars needs={game.needs} /></section>
              <CycleCard game={game} />

              <section className={`${s.card} ${s.wallet}`} aria-label="Il tuo fiato">
                <div className={s.coins} ref={wallet} key={shown}>
                  <Puff size={34} />
                  <p><strong className="t-disp" data-testid="fiato-coins">{shown}</strong> <span>fiato</span></p>
                </div>
                {game.packs > 0 ? (
                  <button type="button" className={s.pack} data-track="fiato.pacco.apri" onClick={(event) => act({ type: "openPack" }, event.currentTarget)}>
                    <span className={s.gift} aria-hidden="true" />
                    Apri il pacco{game.packs > 1 ? ` (${game.packs})` : ""}
                  </button>
                ) : <p className={s.fine}>Settimana perfetta:<br />un pacco a sorpresa</p>}
              </section>

              <section className={s.dock} aria-label="Simula" data-open={more}>
                {more && (
                  <div className={s.more} id="fiato-more">
                    <h3>Quattro settimane in 8 secondi</h3>
                    <div className={s.chips}>
                      {(Object.keys(PATHS) as PathId[]).map((path) => (
                        <button type="button" key={path} data-track={`fiato.percorso.${path}`} onClick={() => playPath(path)}>{PATHS[path]}</button>
                      ))}
                    </div>
                    <h3>Imprevisti</h3>
                    <div className={s.chips}>
                      <button type="button" data-track="fiato.simula.troppo" onClick={(event) => act({ type: "train", ratio: 1.6 }, event.currentTarget)}>Seduta troppo lunga</button>
                      <button type="button" data-track="fiato.simula.assenza" onClick={() => skipDays(4)}>4 giorni via</button>
                      <button type="button" data-track="fiato.simula.dolore" onClick={() => act({ type: "pause", reason: "dolore" })}>Dolore</button>
                      <button type="button" data-track="fiato.simula.malattia" onClick={() => act({ type: "pause", reason: "malattia" })}>Malato</button>
                      <button type="button" data-track="fiato.simula.vacanza" onClick={() => act({ type: "pause", reason: "vacanza" })}>Vacanza</button>
                      <button type="button" data-track="fiato.simula.programma" onClick={() => act({ type: "pause", reason: "programma" })}>Piano in pausa</button>
                    </div>
                    <h3>Ricomincia</h3>
                    <div className={s.chips}>
                      <button type="button" data-track="fiato.simula.cucciolo" onClick={() => reset(newCycle(current.current))}>Nuovo cucciolo</button>
                      <button type="button" data-track="fiato.simula.zero" onClick={() => reset(newGame())}>Da zero</button>
                      <button type="button" data-track="fiato.simula.demo" onClick={() => reset(demoGame())}>Stato iniziale</button>
                    </div>
                  </div>
                )}
                <p className={s.dockDay}>
                  <b>Simula</b>
                  {playing
                    ? <span data-testid="fiato-playing">{PATHS[playing.path]} · giorno {playing.day} di {playing.of}</span>
                    : <span>{WEEKDAYS[game.day % 7]} · {planned ? "giorno di seduta" : "giorno di riposo"}</span>}
                </p>
                <div className={s.dayActions}>
                  {DAY_ACTIONS.map(({ id, label, icon }) => {
                    const done = id === "meal" ? game.today.meal : id === "train" ? game.today.sessions > 0 : id === "rest" ? game.today.rest : game.today.checkin;
                    return (
                      <button type="button" key={id} data-done={done} data-track={`fiato.simula.${id}`} {...dis(playing !== null, "in_caricamento")}
                        onClick={(event) => { if (!playing) act({ type: id }, event.currentTarget); }}>
                        <Icon name={icon} size={19} />{label}
                        {done && <span className={s.srOnly}> · fatto oggi</span>}
                      </button>
                    );
                  })}
                </div>
                <div className={s.dockRow}>
                  {playing ? (
                    <button type="button" className={s.primary} data-track="fiato.percorso.ferma" onClick={stopTimers}>Ferma il percorso</button>
                  ) : game.pause ? (
                    <button type="button" className={s.primary} data-track="fiato.simula.riprendi" onClick={() => act({ type: "resume" })}>Riprendi il ciclo</button>
                  ) : null}
                  {!playing && (
                    <>
                      <button type="button" className={game.pause ? undefined : s.primary} data-track="fiato.simula.domani"
                        onClick={(event) => act({ type: "nextDay" }, event.currentTarget)}>
                        Passa un giorno <Icon name="chev" size={15} />
                      </button>
                      <button type="button" data-track="fiato.simula.altro" aria-expanded={more} aria-controls="fiato-more" onClick={() => setMore(!more)}>
                        <Icon name="sliders" size={16} /> {more ? "Chiudi" : "Percorsi"}
                      </button>
                    </>
                  )}
                </div>
              </section>
            </div>

            <div className={s.below}>
              <Shop game={game} shown={shown} act={act} />
              <Collection game={game} peek={peek} setPeek={setPeek} />
            </div>
          </>
        )}

        {scene === "oggi" && (
          <section className={s.today} aria-labelledby="fiato-today-title">
            <header className={s.todayHead}>
              <div><span className="t-lbl">Martedì 29 dicembre</span><h1 id="fiato-today-title" className="ui-hd-greet"><span className="t-ser">Buongiorno,</span> Samuele</h1></div>
              <div className={s.todayProfile}>
                <button type="button" aria-label={`Apri la Casa di Fiato: ${MOODS[mood].title.toLowerCase()}`} title="Casa di Fiato" className={s.avatarFiato} data-track="fiato.oggi.casa"
                  onClick={() => { moveFocus.current = true; show("casa"); }}>
                  <FiatoPicture look={{ ...look, items: look.items.filter((id) => id === "cap" || id === "crown") }} />
                </button>
                <ProfileAvatar initials="S" />
              </div>
            </header>
            <div className={s.todayGrid}>
              <article className={`${s.card} ${s.runCard}`}>
                <div className={s.runHead}>
                  <div><span className="t-lbl">Oggi, corsa</span><h2 className="t-disp">Soglia<br />3 × 2 km</h2></div>
                  <div className={s.runner} aria-hidden="true"><RunnerAnim kind="tempo" ground={false} /></div>
                </div>
                <dl className={s.readings}>
                  <div><dt>Durata</dt><dd>58 <small>min</small></dd></div>
                  <div><dt>Distanza</dt><dd>11,8 <small>km</small></dd></div>
                  <div><dt>Al ritmo</dt><dd>4:35 <small>/km</small></dd></div>
                </dl>
                <p>Le ripetute vanno corse in controllo, con due minuti per recuperare.</p>
              </article>
              <aside className={s.todaySide}>
                <div className={s.card}><span className="t-lbl">Prontezza</span><p><strong className="t-disp">82</strong> Pronto per spingere</p></div>
                <div className={s.card}><span className="t-lbl">Prima di correre</span><p>40 g di carboidrati</p></div>
              </aside>
            </div>
          </section>
        )}

        {(scene === "pasto" || scene === "seduta") && (
          <section className={`${s.room} ${s.moment}`} data-mood={mood} aria-labelledby="fiato-moment-title">
            <header className={s.roomHead}>
              <h1 id="fiato-moment-title" className={`t-disp ${s.title}`}>
                {scene === "pasto" ? (game.today.meal ? "Pasto salvato" : "Il tuo pasto") : (game.today.sessions ? "Seduta fatta" : "Fine seduta")}
              </h1>
            </header>
            <p className={`t-ser ${s.sentence}`} role="status">
              {beat || momentRecorded ? sentence : scene === "pasto" ? "Qualunque sia il pasto, Fiato lo condivide con te." : "Chiudi la seduta: Fiato fa gli ultimi passi con te."}
            </p>
            <FiatoStage look={look} />
            <div className={s.momentActions}>
              {busy ? (
                <Button inline variant="secondary" data-track="fiato.momento.salta" onClick={stopTimers}>Salta animazione</Button>
              ) : (
                <Button inline data-track="fiato.momento.riproduci" onClick={() => {
                  if (!momentRecorded) act({ type: scene === "pasto" ? "meal" : "train" });
                  else if (scene === "pasto") playMeal();
                  else playWorkout();
                }}>{momentRecorded ? "Rivedi" : scene === "pasto" ? "Registra un pasto" : "Concludi seduta"}</Button>
              )}
              <Button inline variant="secondary" data-track="fiato.momento.casa" onClick={() => show("casa")}>Torna a Casa</Button>
            </div>
          </section>
        )}

        {scene === "confronto" && <Compare />}
      </div>

      <div className={s.flights} aria-hidden="true">
        {flights.map((flight) => (
          <span key={flight.id} className={s.flight} data-loss={flight.amount < 0}
            style={{ left: flight.x, top: flight.y, "--dx": `${flight.dx}px`, "--dy": `${flight.dy}px` } as CSSProperties}
            onAnimationEnd={() => setFlights((list) => list.filter((item) => item.id !== flight.id))}>
            <Puff size={16} />{flight.amount > 0 ? `+${flight.amount}` : flight.amount}
          </span>
        ))}
      </div>

      {game.reveal && !playing && <Reveal game={game} onClose={() => commit(step(current.current, { type: "dismiss" }))} />}
    </div>
  );
}
