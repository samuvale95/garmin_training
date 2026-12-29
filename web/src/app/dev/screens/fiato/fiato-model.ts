// Le regole di gioco di Fiato, proposta da provare. Funzione pura: niente React, date o rete.
// I punti partono da training_plan/progress.py; il pasto registrato è l'unico nuovo.

export const CYCLE_DAYS = 28;
export const POINTS = { session: 10, rest: 5, checkin: 3, meal: 3, over: -10 } as const;
export const REST_PAID_PER_WEEK = 2;
export const OVER_RATIO = 1.3;
export const NEED_LOW = 25;
export const LETHARGY_AFTER = 4;
export const WAKE_GOOD_DAYS = 3;
export const PERFECT_MEAL_DAYS = 5;
export const PACK_BONUS = 25;

export const NEEDS_START = { energy: 60, rest: 70, belly: 60 };
export const NEEDS_PER_DAY = { energy: -14, rest: -8, belly: -40 };
export const NEEDS_SESSION = { energy: 35, rest: -10 };
export const NEEDS_REST_PLANNED = 35;
export const NEEDS_REST_EXTRA = 20;
export const NEEDS_MEAL = 45;
export const NEEDS_OVER_REST = -40;
/** Tempo e sedute normali non portano il Riposo sotto questa soglia: sfinito si diventa solo strafacendo. */
export const REST_FLOOR = 30;

/** Il piano finto della prova: lunedì = 0. Quattro sedute, tre riposi. */
export const WEEK_PLAN = [false, true, true, false, true, false, true];
export const WEEKDAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
export const STAGES = ["Cucciolo", "Piccolo", "Ragazzo", "Grande"];

export type Form = "cometa" | "scatto" | "luna" | "pomo" | "patata";

export const FORMS: Record<Form, { name: string; rarity: string; hint: string; story: string }> = {
  cometa: {
    name: "Cometa", rarity: "Rara",
    hint: "Costanza in tutto: sedute, riposi e pasti, mai oltre il piano.",
    story: "Movimento, riposo e pappa non sono mai mancati. Fiato brilla.",
  },
  scatto: {
    name: "Scatto", rarity: "Allenamento",
    hint: "Almeno 3 sedute del piano su 4, senza strafare.",
    story: "Con tante sedute fatte bene, Fiato è diventato agile e veloce.",
  },
  luna: {
    name: "Luna", rarity: "Riposo",
    hint: "Quasi tutti i riposi confermati, con un po’ di movimento.",
    story: "Fiato ha recuperato bene: è morbido, calmo e sereno.",
  },
  pomo: {
    name: "Pomo", rarity: "Pasti",
    hint: "Un pasto registrato in almeno 3 giorni su 4.",
    story: "La tavola non è mai stata vuota: Fiato ha preso un bel colore.",
  },
  patata: {
    name: "Patata", rarity: "Comune",
    hint: "Arriva quando il ciclo scorre tranquillo, con poche cure.",
    story: "Fiato si è goduto il divano. Pigro, ma simpaticissimo.",
  },
};

export const FORM_ORDER: Form[] = ["cometa", "scatto", "luna", "pomo", "patata"];

export type ItemId = "plant" | "ball" | "rug" | "cap" | "lamp" | "shoes" | "crown";
export type Slot = "testa" | "piedi" | "casa";

export const ITEMS: { id: ItemId; label: string; price: number | null; slot: Slot }[] = [
  { id: "plant", label: "Pianta", price: 30, slot: "casa" },
  { id: "ball", label: "Palla", price: 40, slot: "casa" },
  { id: "rug", label: "Tappeto", price: 50, slot: "casa" },
  { id: "cap", label: "Cappellino", price: 60, slot: "testa" },
  { id: "lamp", label: "Lampada", price: 70, slot: "casa" },
  { id: "shoes", label: "Scarpe rosse", price: 90, slot: "piedi" },
  { id: "crown", label: "Corona di carta", price: null, slot: "testa" },
];

/** Ordine di uscita dai pacchi: prima la corona, che non si compra. */
const PACK_ORDER: ItemId[] = ["crown", "ball", "plant", "rug", "lamp"];

export type PauseReason = "dolore" | "malattia" | "vacanza" | "programma";

export type Mood =
  | "sveglio" | "contento" | "mangia" | "corre" | "festa" | "stanco" | "dorme" | "affamato"
  | "pigro" | "letargo" | "dolorante" | "malato" | "vacanza" | "pausa";

export const MOODS: Record<Mood, { title: string; sentence: string; png: string }> = {
  sveglio: { title: "Sveglio", sentence: "Fiato è sveglio e curioso.", png: "neutro" },
  contento: { title: "Contento", sentence: "Fiato sta proprio bene.", png: "facile" },
  mangia: { title: "Mangia", sentence: "Fiato si gusta il pasto con te.", png: "facile" },
  corre: { title: "Corre", sentence: "Fiato corre con te!", png: "facile" },
  festa: { title: "Festa", sentence: "Fiato fa festa!", png: "festa" },
  stanco: { title: "Sfinito", sentence: "Fiato è sfinito: gli serve riposo.", png: "dura" },
  dorme: { title: "Dorme", sentence: "Fiato dorme beato e recupera.", png: "giusta" },
  affamato: { title: "Affamato", sentence: "Fiato ha fame: brontola e guarda il piatto.", png: "perplesso" },
  pigro: { title: "Impigrito", sentence: "Fiato si è seduto. Vorrebbe sgranchirsi.", png: "perplesso" },
  letargo: { title: "Letargo", sentence: "Fiato è in letargo. Tre giorni buoni lo svegliano.", png: "giusta" },
  dolorante: { title: "Dolorante", sentence: "Fiato si riguarda con te. Il ciclo aspetta.", png: "dolore" },
  malato: { title: "Malato", sentence: "Fiato sta al caldo. Il ciclo aspetta.", png: "dolore" },
  vacanza: { title: "In vacanza", sentence: "Fiato è in vacanza. Il ciclo aspetta.", png: "facile" },
  pausa: { title: "In pausa", sentence: "Piano in pausa: Fiato e il ciclo aspettano.", png: "neutro" },
};

export type Needs = { energy: number; rest: number; belly: number };

export type Tally = {
  days: number;
  planned: number;
  done: number;
  restDays: number;
  rested: number;
  mealDays: number;
  overDays: number;
  slept: boolean;
};

export type Today = { meal: boolean; sessions: number; done: boolean; rest: boolean; checkin: boolean; over: boolean; restPaid: boolean };

export type Gesture = "meal" | "train" | "rest" | "checkin" | "pack";

export type GameEvent =
  | { kind: "coins"; amount: number; from: Gesture }
  | { kind: "note"; text: string }
  | { kind: "pack" }
  | { kind: "opened"; item: ItemId | null }
  | { kind: "lethargy" }
  | { kind: "wake" }
  | { kind: "reveal"; form: Form };

export type Game = {
  day: number;
  cycle: number;
  cycleDay: number;
  needs: Needs;
  fiato: number;
  today: Today;
  week: Tally;
  total: Tally;
  restPaidThisWeek: number;
  penalised: boolean;
  absent: number;
  lethargy: { good: number } | null;
  pause: PauseReason | null;
  owned: ItemId[];
  equipped: ItemId[];
  packs: number;
  collection: Partial<Record<Form, number>>;
  reveal: { form: Form; cycle: number; total: Tally } | null;
  events: GameEvent[];
};

export type Action =
  | { type: "meal"; kcal?: number }
  | { type: "train"; ratio?: number }
  | { type: "rest" }
  | { type: "checkin" }
  | { type: "nextDay" }
  | { type: "pause"; reason: PauseReason }
  | { type: "resume" }
  | { type: "buy"; item: ItemId }
  | { type: "toggle"; item: ItemId }
  | { type: "openPack" }
  | { type: "dismiss" };

const emptyTally = (): Tally => ({ days: 0, planned: 0, done: 0, restDays: 0, rested: 0, mealDays: 0, overDays: 0, slept: false });
const emptyToday = (): Today => ({ meal: false, sessions: 0, done: false, rest: false, checkin: false, over: false, restPaid: false });

export function newGame(): Game {
  return {
    day: 0, cycle: 1, cycleDay: 0, needs: { ...NEEDS_START }, fiato: 0,
    today: emptyToday(), week: emptyTally(), total: emptyTally(), restPaidThisWeek: 0, penalised: false,
    absent: 0, lethargy: null, pause: null, owned: [], equipped: [], packs: 0, collection: {}, reveal: null, events: [],
  };
}

/** Un Fiato appena nato che conserva fiato, oggetti, pacchi e collezione. */
export function newCycle(game: Game): Game {
  return {
    ...newGame(),
    cycle: game.total.days ? game.cycle + 1 : game.cycle,
    day: game.day,
    fiato: game.fiato, owned: game.owned, equipped: game.equipped, packs: game.packs, collection: game.collection,
  };
}

export const isTrainingDay = (day: number) => WEEK_PLAN[day % 7];
export const stageOf = (game: Game) => Math.min(4, Math.floor(game.cycleDay / 7) + 1);

const clamp = (value: number) => Math.max(0, Math.min(100, value));
function feed(needs: Needs, delta: Partial<Needs>): Needs {
  return {
    energy: clamp(needs.energy + (delta.energy ?? 0)),
    rest: clamp(needs.rest + (delta.rest ?? 0)),
    belly: clamp(needs.belly + (delta.belly ?? 0)),
  };
}

/** La fatica ordinaria: toglie riposo senza scendere sotto la soglia. */
const tire = (needs: Needs, delta: number) => (needs.rest > REST_FLOOR ? Math.max(REST_FLOOR, needs.rest + delta) : needs.rest);

/** Accredita (o toglie) fiato. Il saldo non scende sotto zero. */
function pay(game: Game, amount: number, from: Gesture): Game {
  const fiato = Math.max(0, game.fiato + amount);
  const moved = fiato - game.fiato;
  return moved ? { ...game, fiato, events: [...game.events, { kind: "coins", amount: moved, from }] } : game;
}

const note = (game: Game, text: string): Game => ({ ...game, events: [...game.events, { kind: "note", text }] });

/** Il riposo vale se lo confermi (tasto Riposo o check-in) in un giorno di riposo senza sedute. */
function confirmRest(game: Game, from: Gesture): Game {
  if (game.today.rest || game.today.sessions || isTrainingDay(game.day)) return game;
  const paid = game.restPaidThisWeek < REST_PAID_PER_WEEK;
  const next: Game = {
    ...game,
    needs: feed(game.needs, { rest: NEEDS_REST_PLANNED }),
    today: { ...game.today, rest: true, restPaid: paid },
    restPaidThisWeek: game.restPaidThisWeek + (paid ? 1 : 0),
  };
  return paid ? pay(next, POINTS.rest, from) : note(next, "Riposo contato. Il premio vale per due riposi a settimana.");
}

function train(game: Game, ratio: number): Game {
  if (game.pause) return note(game, "Il ciclo è in pausa: Fiato aspetta, senza premi né penalità.");
  const planned = isTrainingDay(game.day);
  const over = !planned || game.today.sessions > 0 || ratio > OVER_RATIO;
  let next: Game = { ...game, today: { ...game.today, sessions: game.today.sessions + 1 } };

  if (!over) {
    const needs = { ...feed(next.needs, { energy: NEEDS_SESSION.energy }), rest: tire(next.needs, NEEDS_SESSION.rest) };
    next = { ...next, needs, today: { ...next.today, done: true } };
    return pay(next, POINTS.session, "train");
  }

  // Un giorno oltre il piano non vale: si ritira quello che aveva già dato.
  next = { ...next, needs: feed(next.needs, { rest: NEEDS_OVER_REST }) };
  if (next.today.done) next = pay({ ...next, today: { ...next.today, done: false } }, -POINTS.session, "train");
  if (next.today.rest) {
    const paid = next.today.restPaid;
    next = {
      ...next,
      needs: feed(next.needs, { rest: -NEEDS_REST_PLANNED }),
      today: { ...next.today, rest: false, restPaid: false },
      restPaidThisWeek: next.restPaidThisWeek - (paid ? 1 : 0),
    };
    if (paid) next = pay(next, -POINTS.rest, "train");
  }
  next = { ...next, today: { ...next.today, over: true } };
  if (!next.penalised) next = pay({ ...next, penalised: true }, POINTS.over, "train");
  return note(next, "Troppo per Fiato: oggi niente premio, ha bisogno di recuperare.");
}

/** Che forma prende Fiato, dai quattro numeri del ciclo. */
export function formOf(tally: Tally): Form {
  const training = tally.planned ? tally.done / tally.planned : 0;
  const rest = tally.restDays ? tally.rested / tally.restDays : 0;
  const food = tally.days ? tally.mealDays / tally.days : 0;
  if (!tally.slept && tally.overDays === 0 && training >= 0.85 && rest >= 0.85 && food >= 0.8) return "cometa";
  if (tally.overDays > 2) return "patata";
  const margin = (score: number, floor: number) => (score - floor) / (1 - floor);
  const candidates: [Form, number][] = [];
  if (training >= 0.75 && tally.overDays <= 1) candidates.push(["scatto", margin(training, 0.75)]);
  if (rest >= 0.85 && training >= 0.4) candidates.push(["luna", margin(rest, 0.85)]);
  if (food >= 0.75) candidates.push(["pomo", margin(food, 0.75)]);
  return candidates.sort((a, b) => b[1] - a[1])[0]?.[0] ?? "patata";
}

export function isPerfectWeek(week: Tally) {
  return week.days === 7 && week.done === week.planned && week.rested === week.restDays
    && week.mealDays >= PERFECT_MEAL_DAYS && week.overDays === 0 && !week.slept;
}

function count(tally: Tally, game: Game): Tally {
  const planned = isTrainingDay(game.day);
  return {
    days: tally.days + 1,
    planned: tally.planned + (planned ? 1 : 0),
    done: tally.done + (planned && game.today.done ? 1 : 0),
    restDays: tally.restDays + (planned ? 0 : 1),
    rested: tally.rested + (!planned && game.today.rest ? 1 : 0),
    mealDays: tally.mealDays + (game.today.meal ? 1 : 0),
    overDays: tally.overDays + (game.today.over ? 1 : 0),
    slept: tally.slept,
  };
}

function nextDay(game: Game): Game {
  const tomorrow = (state: Game): Game => ({ ...state, day: state.day + 1, today: emptyToday() });
  const present = game.today.meal || game.today.checkin || game.today.rest || game.today.sessions > 0;

  if (game.pause) return tomorrow({ ...game, absent: 0 });

  if (game.lethargy) {
    const respected = isTrainingDay(game.day) ? game.today.done : game.today.rest;
    const good = game.lethargy.good + (respected && !game.today.over ? 1 : 0);
    if (good < WAKE_GOOD_DAYS) return tomorrow({ ...game, lethargy: { good } });
    return tomorrow({ ...game, lethargy: null, absent: 0, events: [...game.events, { kind: "wake" }] });
  }

  let next: Game = {
    ...game,
    week: count(game.week, game),
    total: count(game.total, game),
    needs: { ...feed(game.needs, { energy: NEEDS_PER_DAY.energy, belly: NEEDS_PER_DAY.belly }), rest: tire(game.needs, NEEDS_PER_DAY.rest) },
    absent: present ? 0 : game.absent + 1,
    cycleDay: game.cycleDay + 1,
  };

  if (next.absent >= LETHARGY_AFTER) {
    next = {
      ...next,
      lethargy: { good: 0 },
      week: { ...next.week, slept: true },
      total: { ...next.total, slept: true },
      events: [...next.events, { kind: "lethargy" }],
    };
  }

  if (next.cycleDay % 7 === 0) {
    if (isPerfectWeek(next.week)) next = { ...next, packs: next.packs + 1, events: [...next.events, { kind: "pack" }] };
    next = { ...next, week: emptyTally(), restPaidThisWeek: 0, penalised: false };
  }

  if (next.cycleDay >= CYCLE_DAYS) {
    const form = formOf(next.total);
    next = {
      ...next,
      reveal: { form, cycle: next.cycle, total: next.total },
      collection: { ...next.collection, [form]: (next.collection[form] ?? 0) + 1 },
      cycle: next.cycle + 1,
      cycleDay: 0,
      total: emptyTally(),
      lethargy: null,
      absent: 0,
      events: [...next.events, { kind: "reveal", form }],
    };
  }
  return tomorrow(next);
}

export function step(previous: Game, action: Action): Game {
  const game: Game = { ...previous, events: [] };
  switch (action.type) {
    case "meal": {
      // Di un pasto conta solo che è stato registrato: kcal e contenuto non entrano mai.
      const next: Game = { ...game, needs: feed(game.needs, { belly: NEEDS_MEAL }), today: { ...game.today, meal: true } };
      return game.today.meal ? note(next, "Buono! Il premio del pasto arriva una volta al giorno.") : pay(next, POINTS.meal, "meal");
    }
    case "train":
      return train(game, action.ratio ?? 1);
    case "rest": {
      if (game.pause) return note(game, "Il ciclo è già in pausa: Fiato riposa protetto.");
      if (game.today.sessions) return note(game, "Oggi c’è già stata una seduta.");
      if (!isTrainingDay(game.day)) return confirmRest(game, "rest");
      if (game.today.rest) return game;
      const next: Game = { ...game, needs: feed(game.needs, { rest: NEEDS_REST_EXTRA }), today: { ...game.today, rest: true } };
      return note(next, "Oggi il piano aveva una seduta: il riposo fa bene, il premio resta ai giorni di riposo.");
    }
    case "checkin": {
      if (game.today.checkin) return note(game, "Check-in di oggi già fatto.");
      const next = pay({ ...game, today: { ...game.today, checkin: true } }, POINTS.checkin, "checkin");
      return next.pause ? next : confirmRest(next, "checkin");
    }
    case "nextDay":
      return nextDay(game);
    case "pause":
      return { ...game, pause: action.reason };
    case "resume":
      return { ...game, pause: null, absent: 0 };
    case "buy": {
      const item = ITEMS.find((entry) => entry.id === action.item);
      if (!item || item.price === null || game.owned.includes(item.id) || game.fiato < item.price) return game;
      return equip({ ...game, fiato: game.fiato - item.price, owned: [...game.owned, item.id] }, item.id);
    }
    case "toggle": {
      if (!game.owned.includes(action.item)) return game;
      return game.equipped.includes(action.item)
        ? { ...game, equipped: game.equipped.filter((id) => id !== action.item) }
        : equip(game, action.item);
    }
    case "openPack": {
      if (game.packs < 1) return game;
      const item = PACK_ORDER.find((id) => !game.owned.includes(id)) ?? null;
      let next: Game = { ...game, packs: game.packs - 1, events: [{ kind: "opened", item }] };
      if (!item) return pay(next, PACK_BONUS, "pack");
      next = { ...next, owned: [...next.owned, item] };
      return equip(next, item);
    }
    case "dismiss":
      return { ...game, reveal: null };
  }
}

/** In testa e ai piedi si porta un oggetto per volta. */
function equip(game: Game, id: ItemId): Game {
  const slot = ITEMS.find((item) => item.id === id)!.slot;
  const kept = game.equipped.filter((other) => slot === "casa" || ITEMS.find((item) => item.id === other)!.slot !== slot);
  return { ...game, equipped: [...kept.filter((other) => other !== id), id] };
}

export function moodOf(game: Game): Mood {
  if (game.pause) return ({ dolore: "dolorante", malattia: "malato", vacanza: "vacanza", programma: "pausa" } as const)[game.pause];
  if (game.lethargy) return "letargo";
  if (game.today.over || game.needs.rest < NEED_LOW) return "stanco";
  if (game.needs.belly < NEED_LOW) return "affamato";
  if (game.needs.energy < NEED_LOW) return "pigro";
  if (game.today.rest) return "dorme";
  if (game.today.done || game.today.meal) return "contento";
  return "sveglio";
}

export type PathId = "curato" | "troppo" | "trascurato" | "malato";

export const PATHS: Record<PathId, string> = {
  curato: "Curato",
  troppo: "Si allena troppo",
  trascurato: "Trascurato",
  malato: "Malato una settimana",
};

/** Cosa succede nel giorno `index` (da zero) di un percorso di prova. */
export function pathActions(path: PathId, index: number, game: Game): Action[] {
  const training = isTrainingDay(game.day);
  const good: Action[] = training
    ? [{ type: "checkin" }, { type: "train" }, { type: "meal" }]
    : [{ type: "rest" }, { type: "checkin" }, { type: "meal" }];
  switch (path) {
    case "curato":
      return good;
    case "troppo":
      return training
        ? [{ type: "train" }, { type: "train" }, { type: "meal" }]
        : [{ type: "train" }, { type: "meal" }];
    case "malato":
      if (index >= 9 && index < 16) return index === 9 ? [{ type: "pause", reason: "malattia" }] : [];
      return index === 16 ? [{ type: "resume" }, ...good] : good;
    case "trascurato": {
      // Presenze rade, poi una settimana di assenza (letargo), tre giorni buoni, di nuovo rade.
      if (index >= 8 && index < 15) return [];
      if (game.lethargy) return training ? [{ type: "train" }] : [{ type: "rest" }];
      const actions: Action[] = [];
      if (index % 5 === 0) actions.push({ type: "meal" });
      if (index % 3 === 0) actions.push({ type: "checkin" });
      // Qualche seduta, mai nel giorno sbagliato: trascurato non vuol dire spremuto.
      if (training && index % 4 === 0) actions.push({ type: "train" });
      return actions;
    }
  }
}

export type Frame = { index: number; game: Game };

/** Fa scorrere un percorso fino alla trasformazione: un fotogramma per giorno. */
export function runPath(path: PathId, start: Game = newGame()): Frame[] {
  let game: Game = { ...start, reveal: null };
  const frames: Frame[] = [];
  for (let index = 0; index < 90; index++) {
    for (const action of pathActions(path, index, game)) game = step(game, action);
    frames.push({ index, game });
    game = step(game, { type: "nextDay" });
    if (game.reveal) break;
  }
  frames.push({ index: frames.length, game });
  return frames;
}

/** Lo stato con cui si apre la prova: settimana 2, dopo una prima settimana perfetta. */
export function demoGame(): Game {
  let game = newGame();
  for (let index = 0; index < 8; index++) {
    for (const action of pathActions("curato", index, game)) game = step(game, action);
    game = step(game, { type: "nextDay" });
  }
  return { ...game, events: [] };
}
