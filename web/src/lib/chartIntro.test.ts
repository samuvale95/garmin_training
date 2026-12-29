import assert from "node:assert/strict";
import { test } from "node:test";
import { CHART_INTRO_KEY, chartIntroSeen, markChartIntroSeen } from "./chartIntro";
import { kindOf, purgeStorage } from "./storageKeys";

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

test("the chart runs through itself once, and signing out does not bring it back", () => {
  const storage = memory();
  assert.equal(chartIntroSeen(storage), false);
  markChartIntroSeen(storage);
  assert.equal(chartIntroSeen(storage), true);
  assert.equal(kindOf(CHART_INTRO_KEY), "device");
  purgeStorage(storage, { keepAuth: false });
  assert.equal(chartIntroSeen(storage), true);
});

test("where nothing can be remembered the chart stays still", () => {
  const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(chartIntroSeen(blocked), true);
  assert.equal(chartIntroSeen(null), true);
  assert.doesNotThrow(() => markChartIntroSeen(blocked));
});
