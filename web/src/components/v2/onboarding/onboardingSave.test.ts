import assert from "node:assert/strict";
import { test } from "node:test";

import type { AthleteData, AthleteDataInput } from "@/lib/types";

// Two tabs share one localStorage, and each has its own copy of the store: here another
// tab is another instance of the module. The browser's `storage` event is sent by hand.
let meanwhile: (() => void) | undefined; // runs inside the next write: two at the same instant
const storage = new Map<string, string>();
const listeners: ((event: { key: string }) => void)[] = [];
const localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    const other = meanwhile;
    meanwhile = undefined;
    other?.();
    storage.set(key, value);
  },
  removeItem: (key: string) => void storage.delete(key),
};
Object.assign(globalThis, {
  window: { localStorage, addEventListener: (type: string, listener: (event: { key: string }) => void) => type === "storage" && listeners.push(listener) },
});
const { saveRunningAnswers, useOnboarding } = await import("./onboardingStore");

let opened = 0;
/** A new tab (or a reload): its own memory over the same storage. */
const openTab = (): Promise<typeof import("./onboardingStore")> =>
  import(new URL(`./onboardingStore.ts?tab=${++opened}.ts`, import.meta.url).href);
const reloaded = async () => (await openTab()).useOnboarding.getState();
/** What an earlier release left in the browser: the whole draft under one key. */
const oldDraft = (state: object, version = 3) => {
  useOnboarding.getState().reset();
  storage.set("passo-onboarding", JSON.stringify({ version, state }));
};

const today = "2026-12-27";
const start: AthleteData = {
  birth_year: 1990, height_cm: 178, weight_kg: 72, sex: "uomo", experience: "1_3_anni", runs_per_week: 4,
  injuries: [], weekly_minutes: 120, recent_distance_km: null, recent_seconds: null, recent_date: null,
  updated_at: "v1",
};

/** `PUT /profile/athlete` as the server does it: replaces the profile, and refuses a write
 * made on a version that is no longer the stored one. */
function fakeServer(initial: AthleteData | null) {
  let athlete = initial;
  let version = 1;
  const put = (data: AthleteDataInput) => {
    const { expected_updated_at, ...fields } = data;
    if (expected_updated_at !== undefined && expected_updated_at !== (athlete?.updated_at ?? null))
      throw Object.assign(new Error("profile changed"), { code: "profile_changed" });
    athlete = { ...(athlete ?? start), ...fields, updated_at: `v${++version}` } as AthleteData;
  };
  return {
    read: async () => athlete,
    write: async (data: AthleteDataInput) => put(data),
    put,
    get athlete() { return athlete; },
  };
}

test("an answer saved elsewhere between the read and the write is not overwritten", async () => {
  for (const initial of [start, null]) {
    useOnboarding.getState().reset();
    useOnboarding.getState().set({ injuries: ["ginocchio"] });
    const server = fakeServer(initial);
    let other = true;
    const result = await saveRunningAnswers(
      server.read,
      async (data) => {
        if (other) { other = false; server.put({ weight_kg: 70, runs_per_week: 5 }); }
        await server.write(data);
      },
      today,
    );
    assert.equal(result.saved, true);
    assert.equal(server.athlete?.weight_kg, 70);
    assert.equal(server.athlete?.runs_per_week, 5);
    assert.deepEqual(server.athlete?.injuries, ["ginocchio"]);
  }
});

test("two tabs saving on the same read keep both answers", async () => {
  useOnboarding.getState().reset();
  useOnboarding.getState().set({ injuries: ["piede"] });
  const server = fakeServer(start);
  let other = true;
  const result = await saveRunningAnswers(
    server.read,
    async (data) => {
      if (other) {
        other = false;
        // The second tab, with its own answers, saves first.
        useOnboarding.getState().reset();
        useOnboarding.getState().set({ weight: "69" });
        await saveRunningAnswers(server.read, server.write, today);
        useOnboarding.getState().set({ injuries: ["piede"] });
      }
      await server.write(data);
    },
    today,
  );
  assert.equal(result.saved, true);
  assert.deepEqual(server.athlete?.injuries, ["piede"]);
  assert.equal(server.athlete?.weight_kg, 69);
});

test("an answer typed while the save is in flight is kept for the next one", async () => {
  useOnboarding.getState().reset();
  useOnboarding.getState().set({ weight: "69", planning: { weeklyMinutes: "150" } });
  const server = fakeServer(start);
  await saveRunningAnswers(
    server.read,
    async (data) => {
      useOnboarding.getState().set({ height: "181", planning: { weeklyMinutes: "150", recentDistance: "5" } });
      await server.write(data);
    },
    today,
  );
  const left = useOnboarding.getState();
  assert.equal(left.weight, undefined);
  assert.equal(left.height, "181");
  assert.deepEqual(left.planning, { recentDistance: "5" });
});

test("a profile that keeps changing ends in the error, not in a blind write", async () => {
  useOnboarding.getState().reset();
  const server = fakeServer(start);
  let writes = 0;
  await assert.rejects(
    saveRunningAnswers(server.read, async (data) => { writes += 1; server.put({ weight_kg: 60 + writes }); await server.write(data); }, today),
    { code: "profile_changed" },
  );
  assert.equal(writes, 3);
  assert.equal(server.athlete?.weight_kg, 63);
});

test("what another tab saved or typed replaces this tab's old copy of the answers", async () => {
  useOnboarding.getState().reset();
  useOnboarding.getState().set({ weight: "72", height: "180" });
  const other = await openTab();
  const heard = () => listeners.forEach((listener) => listener({ key: "passo-onboarding:injuries" }));
  other.useOnboarding.getState().set({ injuries: ["piede"] });
  heard();
  assert.deepEqual(useOnboarding.getState().injuries, ["piede"]);
  assert.equal(useOnboarding.getState().weight, "72");
  const server = fakeServer(start);
  await other.saveRunningAnswers(server.read, server.write, today);
  heard();
  // Nothing stale is left to overwrite the profile with.
  assert.equal(useOnboarding.getState().weight, undefined);
  assert.equal(useOnboarding.getState().height, undefined);
  assert.equal(useOnboarding.getState().injuries, undefined);
});

// ---- the recent run is one answer ------------------------------------------------------

const ran: AthleteData = { ...start, recent_distance_km: 5, recent_seconds: 1500, recent_date: "2026-12-01" };
const elsewhere = { recent_distance_km: 10, recent_seconds: 3000, recent_date: "2026-12-20" };
const run = (a: AthleteData | null) => [a?.recent_distance_km, a?.recent_seconds, a?.recent_date];

/** A save during which the other tab stores a 10 km: the first write is refused. */
async function saveWhileTheRunChanges(server: ReturnType<typeof fakeServer>) {
  let other = true;
  return saveRunningAnswers(
    server.read,
    async (data) => {
      if (other) { other = false; server.put(elsewhere); }
      await server.write(data);
    },
    today,
  );
}

test("a corrected time is never paired with a distance saved elsewhere", async () => {
  useOnboarding.getState().reset();
  useOnboarding.getState().set({ planning: { recentDuration: "24:00" } });
  const server = fakeServer(ran);
  const result = await saveWhileTheRunChanges(server);
  assert.equal(result.saved, false);
  assert.notDeepEqual(run(server.athlete), [10, 1440, "2026-12-20"]);
});

test("a run changed elsewhere during the save asks which one to keep, then saves it whole", async () => {
  for (const keep of ["mine", "theirs"] as const) {
    useOnboarding.getState().reset();
    useOnboarding.getState().setPlanning("recentDuration", "24:00", ran);
    const server = fakeServer(ran);
    const result = await saveWhileTheRunChanges(server);
    assert.equal(result.saved, false);
    assert.deepEqual(result.conflict, {
      mine: { recentDistance: "5", recentDuration: "24:00", recentDate: "2026-12-01" },
      theirs: { recentDistance: "10", recentDuration: "50:00", recentDate: "2026-12-20" },
    });
    assert.deepEqual(run(server.athlete), [10, 3000, "2026-12-20"]);
    useOnboarding.getState().keepRecent(keep, result.conflict!);
    assert.equal((await saveRunningAnswers(server.read, server.write, today)).saved, true);
    assert.deepEqual(run(server.athlete), keep === "mine" ? [5, 1440, "2026-12-01"] : [10, 3000, "2026-12-20"]);
    assert.equal(useOnboarding.getState().planning, undefined);
    assert.equal(useOnboarding.getState().recentSeen, undefined);
  }
});

test("a run changed before Avanti, or saved identical elsewhere", async () => {
  useOnboarding.getState().reset();
  useOnboarding.getState().setPlanning("recentDuration", "24:00", ran);
  // Changed on another device before this save: asked at once, nothing written.
  const changed = fakeServer({ ...ran, ...elsewhere });
  assert.ok((await saveRunningAnswers(changed.read, changed.write, today)).conflict);
  assert.deepEqual(run(changed.athlete), [10, 3000, "2026-12-20"]);
  // The very run typed here: nothing to ask.
  const same = fakeServer({ ...ran, recent_seconds: 1440 });
  assert.equal((await saveRunningAnswers(same.read, same.write, today)).saved, true);
});

// ---- two tabs, before the storage event arrives -----------------------------------------

test("a field typed here does not erase the one just typed in the other tab", async () => {
  useOnboarding.getState().reset();
  const other = await openTab();
  other.useOnboarding.getState().set({ weight: "70" });
  useOnboarding.getState().set({ height: "181" });
  other.useOnboarding.getState().setPlanning("weeklyMinutes", "200", ran);
  useOnboarding.getState().setPlanning("recentDistance", "5", ran);
  other.useOnboarding.getState().set({ injuries: ["piede"] });
  useOnboarding.getState().reach("come-corri");
  const after = await reloaded();
  assert.deepEqual([after.weight, after.height, after.injuries, after.reached], ["70", "181", ["piede"], "come-corri"]);
  assert.deepEqual([after.planning?.weeklyMinutes, after.planning?.recentDistance], ["200", "5"]);
});

test("two writes at the same instant keep both answers", async () => {
  useOnboarding.getState().reset();
  const other = await openTab();
  meanwhile = () => other.useOnboarding.getState().set({ weight: "70" });
  useOnboarding.getState().set({ height: "181" });
  const after = await reloaded();
  assert.deepEqual([after.weight, after.height], ["70", "181"]);
});

test("opening a legacy draft cannot write an old weight over another tab's edit", async () => {
  const other = await openTab();
  oldDraft({ weight: "70", height: "180" });
  const edit = () => other.useOnboarding.getState().set({ weight: "71" });
  // If opening the draft tries to write a migrated value, the other tab edits first.
  meanwhile = edit;
  await openTab();
  if (meanwhile) {
    meanwhile = undefined;
    edit();
  }
  const after = await reloaded();
  assert.deepEqual([after.weight, after.height], ["71", "180"]);
});

test("a legacy field stays cleared after saving or resetting the draft", async () => {
  oldDraft({ weight: "70", height: "180" });
  const tab = await openTab();
  tab.useOnboarding.getState().set({ weight: undefined });
  assert.equal((await reloaded()).weight, undefined);
  const server = fakeServer(start);
  assert.equal((await tab.saveRunningAnswers(server.read, server.write, today)).saved, true);
  assert.equal(server.athlete?.height_cm, 180);
  assert.equal((await reloaded()).height, undefined);
  tab.useOnboarding.getState().reset();
  assert.deepEqual([...storage.keys()], []);
});

test("an answer typed elsewhere while a save is being forgotten survives", async () => {
  useOnboarding.getState().reset();
  useOnboarding.getState().set({ weight: "69" });
  const other = await openTab();
  const server = fakeServer(start);
  await saveRunningAnswers(
    server.read,
    async (data) => {
      await server.write(data);
      meanwhile = () => other.useOnboarding.getState().set({ weight: "71" });
    },
    today,
  );
  assert.equal((await reloaded()).weight, "71");
});

test("the answers that belong together come from one tab, never half and half", async () => {
  useOnboarding.getState().reset();
  useOnboarding.getState().set({ goalKind: "mezza", raceName: "Mezza di Milano", raceDate: "2027-03-21" });
  useOnboarding.getState().set({ days: [1, 3], longDay: 6, weekdayTime: "45" });
  const other = await openTab();
  other.useOnboarding.getState().set({ goalKind: "10k", raceName: "Corsa di Roma" });
  other.useOnboarding.getState().set({ days: [0, 5], longDay: 5 });
  useOnboarding.getState().set({ raceDate: "2027-04-11" });
  const goal = await reloaded();
  assert.deepEqual([goal.goalKind, goal.raceName, goal.raceDate], ["mezza", "Mezza di Milano", "2027-04-11"]);
  assert.deepEqual([goal.days, goal.longDay, goal.weekdayTime], [[0, 5], 5, "45"]);
});

test("the single draft of earlier releases is read in place, keeping every answer", async () => {
  oldDraft({ weight: "70", planning: { weeklyMinutes: "150" }, goalKind: "10k", days: [0, 2], reached: "obiettivo", draftId: "d1", creditOk: true });
  const after = await reloaded();
  assert.deepEqual(
    [after.weight, after.planning, after.goalKind, after.days, after.reached, after.draftId, after.creditOk],
    ["70", { weeklyMinutes: "150" }, "10k", [0, 2], "obiettivo", "d1", true],
  );
  assert.deepEqual([...storage.keys()], ["passo-onboarding"]);
  // An older one still goes through its own migration first.
  oldDraft({ seeded: true, weight: "72", reached: "import" }, 2);
  const older = await reloaded();
  assert.deepEqual([older.weight, older.reached], [undefined, "storico"]);
});

test("leaving the account leaves no answer in the browser", () => {
  useOnboarding.getState().set({ weight: "70", goalKind: "10k" });
  useOnboarding.getState().reset();
  assert.deepEqual([...storage.keys()], []);
});

// ---- the question about the recent run ---------------------------------------------------

test("a draft that kept only the retyped time asks to type the run again", async () => {
  for (const athlete of [ran, { ...ran, ...elsewhere }]) {
    oldDraft({ planning: { recentDuration: "24:00" } });
    const tab = await openTab();
    const server = fakeServer(athlete);
    const result = await tab.saveRunningAnswers(server.read, server.write, today);
    assert.equal(result.saved, false);
    assert.equal(result.conflict, undefined);
    assert.match(result.errors?.recentDuration ?? "", /24:00.*riscrivi/);
    assert.deepEqual(run(server.athlete), run(athlete));
    tab.useOnboarding.getState().setPlanning("recentDuration", "24:00", athlete);
    assert.equal((await tab.saveRunningAnswers(server.read, server.write, today)).saved, true);
    assert.deepEqual(run(server.athlete), [athlete.recent_distance_km, 1440, athlete.recent_date]);
  }
});

test("the first date edit asks to retype a baseless partial run instead of pairing it with the profile", async () => {
  oldDraft({ planning: { recentDuration: "24:00" } });
  const tab = await openTab();
  const athlete = { ...ran, ...elsewhere };
  const server = fakeServer(athlete);
  const errors = tab.useOnboarding.getState().setPlanning("recentDate", "2026-12-21", athlete);
  assert.match(errors?.recentDuration ?? "", /24:00.*riscrivi/);
  assert.deepEqual(tab.useOnboarding.getState().planning, {
    recentDistance: "", recentDuration: "", recentDate: "2026-12-21",
  });
  assert.equal((await tab.saveRunningAnswers(server.read, server.write, today)).saved, false);
  assert.deepEqual(run(server.athlete), run(athlete));
  tab.useOnboarding.getState().setPlanning("recentDistance", "5", athlete);
  tab.useOnboarding.getState().setPlanning("recentDuration", "24:00", athlete);
  assert.equal((await tab.saveRunningAnswers(server.read, server.write, today)).saved, true);
  assert.deepEqual(run(server.athlete), [5, 1440, "2026-12-21"]);
});

test("a partial draft that remembers its run is completed from it, never from another", async () => {
  oldDraft({ planning: { recentDuration: "24:00" }, recentSeen: { recentDistance: "5", recentDuration: "25:00", recentDate: "2026-12-01" } });
  const tab = await openTab();
  const server = fakeServer({ ...ran, ...elsewhere });
  const result = await tab.saveRunningAnswers(server.read, server.write, today);
  assert.deepEqual(result.conflict?.mine, { recentDistance: "5", recentDuration: "24:00", recentDate: "2026-12-01" });
});

test("a run with a field emptied is an error to correct, not a run to choose", async () => {
  useOnboarding.getState().reset();
  useOnboarding.getState().setPlanning("recentDistance", "", ran);
  const server = fakeServer({ ...ran, ...elsewhere });
  const result = await saveRunningAnswers(server.read, server.write, today);
  assert.equal(result.saved, false);
  assert.equal(result.conflict, undefined);
  assert.ok(result.errors?.recentDistance);
});

test("a choice made after the run was corrected elsewhere changes nothing", async () => {
  for (const keep of ["mine", "theirs"] as const) {
    useOnboarding.getState().reset();
    useOnboarding.getState().setPlanning("recentDuration", "24:00", ran);
    const server = fakeServer({ ...ran, ...elsewhere });
    const { conflict } = await saveRunningAnswers(server.read, server.write, today);
    const other = await openTab();
    other.useOnboarding.getState().setPlanning("recentDuration", "23:00", ran);
    assert.equal(useOnboarding.getState().keepRecent(keep, conflict!), false);
    assert.equal((await reloaded()).planning?.recentDuration, "23:00");
    assert.equal((await saveRunningAnswers(server.read, server.write, today)).conflict?.mine.recentDuration, "23:00");
  }
});

test("once the onboarding is over no profile answer stays in the browser", async () => {
  oldDraft({ weight: "70", injuries: ["ginocchio"], planning: { weeklyMinutes: "90" }, draftId: "d1" });
  useOnboarding.getState().set({ birthYear: "1991" });
  const server = fakeServer(start);
  const profile = () =>
    [...storage.keys()].filter((key) => key === "passo-onboarding" || /:(note:)?(birthYear|height|weight|sex|experience|runsPerWeek|injuries|weeklyMinutes|recentDistance)$/.test(key));

  await assert.rejects(saveRunningAnswers(server.read, async () => { throw new Error("offline"); }, today));
  assert.equal((await reloaded()).weight, "70");
  assert.equal((await reloaded()).birthYear, "1991");

  assert.equal((await saveRunningAnswers(server.read, server.write, today)).saved, true);
  useOnboarding.getState().remember({ finished: true });
  assert.deepEqual(profile(), []);
  const after = await reloaded();
  assert.deepEqual([after.birthYear, after.weight, after.injuries, after.planning], [undefined, undefined, undefined, undefined]);
  // What is not the profile is still there, the old draft's answers included.
  assert.deepEqual([after.finished, after.draftId], [true, "d1"]);
});
