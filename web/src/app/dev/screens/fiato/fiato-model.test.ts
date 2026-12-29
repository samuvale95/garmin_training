import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CYCLE_DAYS, FORM_ORDER, ITEMS, POINTS, demoGame, formOf, isTrainingDay, moodOf, newCycle, newGame, pathActions, runPath, stageOf, step,
  type Action, type Form, type Game,
} from "./fiato-model";

const apply = (game: Game, ...actions: Action[]) => actions.reduce(step, game);
const next: Action = { type: "nextDay" };

/** Gioca giorni interi finché il ciclo finisce. */
function playCycle(script: (game: Game, index: number) => Action[], start = newGame()) {
  let game = start;
  for (let index = 0; index < 120 && !game.reveal; index++) game = apply(game, ...script(game, index), next);
  assert.ok(game.reveal, "il ciclo non è finito");
  return game;
}

const scripts: Record<Form, (game: Game, index: number) => Action[]> = {
  cometa: (game, index) => pathActions("curato", index, game),
  scatto: (game) => isTrainingDay(game.day) ? [{ type: "train" }] : [],
  // Metà delle sedute, tutti i riposi confermati, nessun pasto.
  luna: (game) => isTrainingDay(game.day)
    ? (game.day % 7 < 3 ? [{ type: "train" }] : [{ type: "rest" }])
    : [{ type: "rest" }],
  pomo: () => [{ type: "meal" }],
  patata: (game, index) => pathActions("trascurato", index, game),
};

test("ogni forma è raggiungibile giocando, ed entra nella collezione", () => {
  for (const form of FORM_ORDER) {
    const game = playCycle(scripts[form]);
    assert.equal(game.reveal?.form, form);
    assert.equal(game.collection[form], 1);
    assert.equal(game.cycle, 2);
    assert.equal(game.cycleDay, 0);
    assert.equal(stageOf(game), 1);
  }
});

test("la forma rara chiede costanza in tutto", () => {
  const perfect = { days: 28, planned: 16, done: 16, restDays: 12, rested: 12, mealDays: 28, overDays: 0, slept: false };
  assert.equal(formOf(perfect), "cometa");
  assert.notEqual(formOf({ ...perfect, overDays: 1 }), "cometa");
  assert.notEqual(formOf({ ...perfect, slept: true }), "cometa");
  assert.notEqual(formOf({ ...perfect, done: 12 }), "cometa");
  assert.notEqual(formOf({ ...perfect, rested: 8 }), "cometa");
  assert.notEqual(formOf({ ...perfect, mealDays: 20 }), "cometa");
});

test("quattro stadi, uno per settimana", () => {
  let game = newGame();
  const seen = new Set<number>();
  for (const { game: frame } of runPath("curato")) seen.add(stageOf(frame));
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4]);
  for (let day = 0; day < 7; day++) game = apply(game, { type: "meal" }, next);
  assert.equal(stageOf(game), 2);
});

test("i punti: seduta, riposo (due a settimana), check-in, pasto", () => {
  let game = apply(newGame(), { type: "rest" });
  assert.equal(game.fiato, POINTS.rest);
  game = apply(game, { type: "checkin" }, { type: "checkin" });
  assert.equal(game.fiato, POINTS.rest + POINTS.checkin);
  game = apply(game, next, { type: "train" }, { type: "meal" }, { type: "meal" });
  assert.equal(game.fiato, POINTS.rest + POINTS.checkin + POINTS.session + POINTS.meal);
  // lunedì, giovedì pagati; il terzo riposo (sabato) conta ma non paga.
  let week = newGame();
  const paid: number[] = [];
  for (let day = 0; day < 7; day++) {
    const before = week.fiato;
    week = apply(week, { type: "rest" });
    paid.push(isTrainingDay(day) ? 0 : week.fiato - before);
    week = apply(week, next);
  }
  assert.deepEqual(paid.filter(Boolean), [POINTS.rest, POINTS.rest]);
});

test("il riposo conta solo se confermato: l'assenza non è riposo", () => {
  assert.equal(apply(newGame(), next).total.rested, 0);
  assert.equal(apply(newGame(), { type: "meal" }, next).total.rested, 0);
  assert.equal(apply(newGame(), { type: "checkin" }, next).total.rested, 1);
});

test("settimana perfetta: un pacco, che si apre con un oggetto", () => {
  const game = demoGame();
  assert.equal(game.packs, 1);
  const opened = apply(game, { type: "openPack" });
  assert.equal(opened.packs, 0);
  assert.deepEqual(opened.owned, ["crown"]);
  assert.deepEqual(opened.equipped, ["crown"]);
  assert.deepEqual(apply(opened, { type: "openPack" }), { ...opened, events: [] });
});

test("si compra solo con fiato a sufficienza, un copricapo per volta", () => {
  const poor = apply(newGame(), { type: "buy", item: "cap" });
  assert.deepEqual(poor.owned, []);
  const rich = { ...newGame(), fiato: 500, owned: ["crown" as const], equipped: ["crown" as const] };
  const bought = apply(rich, { type: "buy", item: "cap" }, { type: "buy", item: "cap" }, { type: "buy", item: "shoes" });
  assert.equal(bought.fiato, 500 - ITEMS.find((item) => item.id === "cap")!.price! - ITEMS.find((item) => item.id === "shoes")!.price!);
  assert.deepEqual(bought.equipped, ["cap", "shoes"]);
  assert.deepEqual(apply(rich, { type: "buy", item: "crown" }).equipped, ["crown"]);
});

test("il cibo non dipende da kcal", () => {
  const base = demoGame();
  const plain = apply(base, { type: "meal" });
  for (const kcal of [0, 150, 900, 5000]) assert.deepEqual(apply(base, { type: "meal", kcal }), plain);
  const many = apply(plain, { type: "meal" }, { type: "meal" }, { type: "meal" });
  assert.equal(many.fiato, plain.fiato);
  assert.equal(apply(many, next).total.mealDays, apply(plain, next).total.mealDays);
});

test("troppo allenamento: stanchezza, niente premio", () => {
  const tuesday = apply(newGame(), next);
  const once = apply(tuesday, { type: "train" });
  const twice = apply(once, { type: "train" });
  assert.ok(twice.fiato < once.fiato);
  assert.ok(twice.needs.rest < once.needs.rest);
  assert.ok(twice.needs.energy <= once.needs.energy);
  assert.equal(moodOf(twice), "stanco");
  assert.equal(apply(twice, next).total.done, 0);
  assert.equal(apply(tuesday, { type: "train", ratio: 1.5 }).today.done, false);
  const onRest = apply({ ...newGame(), fiato: 40 }, { type: "train" });
  assert.equal(onRest.fiato, 30);
  // La penalità è una sola per settimana, come in progress.py.
  assert.equal(apply(onRest, next, next, next, { type: "train" }).fiato, 30);
});

test("troppo allenamento non conviene mai (500 cicli a caso)", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const rank = (form: Form) => (form === "cometa" ? 2 : form === "patata" ? 0 : 1);
  for (let run = 0; run < 500; run++) {
    const care = random();
    let plain = newGame();
    let pushed = newGame();
    for (let day = 0; day < 80 && !plain.reveal; day++) {
      const actions: Action[] = [];
      if (random() < care) actions.push({ type: "meal" });
      if (random() < care) actions.push({ type: "checkin" });
      if (random() < care) actions.push({ type: isTrainingDay(plain.day) ? "train" : "rest" });
      plain = apply(plain, ...actions);
      pushed = apply(pushed, ...actions);
      // L'eccesso si aggiunge nei giorni in cui ci sei già: seconda seduta o seduta nel riposo.
      const present = actions.length > 0;
      const excess = pushed.today.sessions > 0 || !isTrainingDay(pushed.day);
      if (present && excess && random() < 0.4) pushed = apply(pushed, { type: "train" });
      for (const key of ["energy", "rest", "belly"] as const) assert.ok(pushed.needs[key] <= plain.needs[key], key);
      assert.ok(pushed.fiato <= plain.fiato);
      plain = apply(plain, next);
      pushed = apply(pushed, next);
      assert.ok(pushed.packs <= plain.packs);
      // L'eccesso non sveglia prima; quando ritarda il risveglio le due storie si separano.
      assert.ok(pushed.lethargy || !plain.lethargy);
      if (pushed.lethargy && !plain.lethargy) break;
      assert.equal(pushed.cycleDay, plain.cycleDay);
    }
    if (plain.reveal && pushed.reveal) assert.ok(rank(pushed.reveal.form) <= rank(plain.reveal.form), `${pushed.reveal.form} > ${plain.reveal.form}`);
  }
});

test("la pausa protegge: nessun calo, nessun letargo, ciclo fermo", () => {
  for (const reason of ["dolore", "malattia", "vacanza", "programma"] as const) {
    const before = apply(demoGame(), { type: "pause", reason });
    let game = before;
    for (let day = 0; day < 30; day++) game = apply(game, next);
    assert.deepEqual(game.needs, before.needs);
    assert.deepEqual(game.total, before.total);
    assert.equal(game.cycleDay, before.cycleDay);
    assert.equal(game.fiato, before.fiato);
    assert.equal(game.lethargy, null);
    assert.equal(game.day, before.day + 30);
    assert.equal(apply(game, { type: "train" }).fiato, before.fiato);
    assert.equal(apply(game, { type: "resume" }, next).cycleDay, before.cycleDay + 1);
  }
  const sick = runPath("malato").at(-1)!.game;
  const well = runPath("curato").at(-1)!.game;
  assert.equal(sick.reveal?.form, well.reveal?.form);
  assert.equal(sick.day, well.day + 7);
});

test("letargo dopo quattro giorni di assenza, sveglia dopo tre giorni buoni", () => {
  let game = demoGame();
  for (let day = 0; day < 3; day++) game = apply(game, next);
  assert.equal(game.lethargy, null);
  game = apply(game, next);
  assert.deepEqual(game.lethargy, { good: 0 });
  assert.equal(moodOf(game), "letargo");
  const frozen = game.cycleDay;
  game = apply(game, next, next, next);
  assert.equal(game.cycleDay, frozen);
  const care = (state: Game) => apply(state, { type: isTrainingDay(state.day) ? "train" : "rest" }, next);
  // Un giorno vuoto in mezzo non azzera quelli buoni.
  game = care(care(game));
  game = apply(game, next);
  assert.deepEqual(game.lethargy, { good: 2 });
  assert.equal(game.cycleDay, frozen);
  game = care(game);
  assert.equal(game.lethargy, null);
  assert.equal(game.cycleDay, frozen);
  assert.equal(apply(game, next).cycleDay, frozen + 1);
});

test("i bisogni calano e l'umore lo mostra", () => {
  assert.equal(moodOf(apply(newGame(), next)), "affamato");
  const lazy = { ...newGame(), needs: { energy: 10, rest: 80, belly: 80 } };
  assert.equal(moodOf(lazy), "pigro");
  assert.equal(moodOf({ ...lazy, needs: { energy: 80, rest: 10, belly: 10 } }), "stanco");
});

test("nessun percorso finisce con la morte: ogni ciclo arriva alla trasformazione", () => {
  for (const path of ["curato", "troppo", "trascurato", "malato"] as const) {
    const frames = runPath(path);
    const last = frames.at(-1)!.game;
    assert.ok(last.reveal, path);
    assert.equal(last.total.days, 0);
    assert.ok(frames.length > CYCLE_DAYS);
  }
  assert.ok(runPath("trascurato").some((frame) => frame.game.lethargy));
  assert.equal(runPath("troppo").at(-1)!.game.reveal?.form, "patata");
  assert.equal(runPath("troppo").at(-1)!.game.fiato < runPath("curato").at(-1)!.game.fiato, true);
});

test("un ciclo nuovo conserva collezione e oggetti", () => {
  const done = playCycle(scripts.cometa);
  const fresh = newCycle({ ...done, reveal: null });
  assert.equal(fresh.fiato, done.fiato);
  assert.deepEqual(fresh.collection, done.collection);
  assert.equal(fresh.cycleDay, 0);
});

test("sfinito arriva solo dall'eccesso, non dalla trascuratezza", () => {
  let game = newGame();
  for (let day = 0; day < 40; day++) game = apply(game, next);
  assert.ok(game.needs.rest >= 30);
  for (const { game: frame } of runPath("trascurato")) assert.notEqual(moodOf(frame), "stanco");
  assert.ok(runPath("troppo").some((frame) => moodOf(frame.game) === "stanco"));
});

test("i percorsi rapidi finiscono uguale da qualunque giorno della settimana", () => {
  const expected = { curato: "cometa", troppo: "patata", trascurato: "patata", malato: "cometa" } as const;
  for (let weekday = 0; weekday < 7; weekday++) {
    for (const path of ["curato", "troppo", "trascurato", "malato"] as const) {
      const frames = runPath(path, { ...newGame(), day: weekday });
      assert.equal(frames.at(-1)!.game.reveal?.form, expected[path], `${path} dal giorno ${weekday}`);
      if (path === "trascurato") assert.ok(frames.some((frame) => frame.game.lethargy), `letargo dal giorno ${weekday}`);
    }
  }
});

test("un percorso lanciato a ciclo in corso conserva il giorno della settimana", () => {
  const current = demoGame();
  assert.equal(newCycle(current).day, current.day);
});
