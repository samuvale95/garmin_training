import assert from "node:assert/strict";
import { test } from "node:test";
import { dehydrate, hydrate, QueryClient, QueryObserver } from "@tanstack/query-core";
import { CALENDAR_WRITTEN_KEY, invalidateRestoredCalendar, markCalendarWritten, refreshCalendar } from "./calendarCache";

const WEEK = ["garmin", "workouts", "2026-12-28", "2027-01-03"];

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

test("a cache persisted before a write is not restored as fresh", async () => {
  const storage = memoryStorage();
  const before = new QueryClient();
  before.setQueryData(WEEK, "old", { updatedAt: Date.now() - 1_000 });
  const persisted = JSON.parse(JSON.stringify(dehydrate(before)));
  // The page is closed before the persister writes the invalidation.
  markCalendarWritten(storage);

  const after = new QueryClient();
  hydrate(after, persisted);
  await invalidateRestoredCalendar(after, storage);
  assert.equal(after.getQueryState(WEEK)?.isInvalidated, true);
});

test("what was read after the last write stays fresh", async () => {
  const storage = memoryStorage();
  storage.setItem(CALENDAR_WRITTEN_KEY, String(Date.now() - 1_000));
  const client = new QueryClient();
  client.setQueryData(WEEK, "new");
  await invalidateRestoredCalendar(client, storage);
  assert.equal(client.getQueryState(WEEK)?.isInvalidated, false);
});

test("a first read still in flight during the write is not kept", async () => {
  const client = new QueryClient();
  const answers: Array<(value: string) => void> = [];
  const observer = new QueryObserver(client, { queryKey: WEEK, queryFn: ({ signal }) => {
    void signal;
    return new Promise<string>((resolve) => answers.push(resolve));
  } });
  const stop = observer.subscribe(() => {});
  const done = refreshCalendar(client, memoryStorage());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answers.length, 2);
  answers[0]("old");
  answers[1]("new");
  await done;
  assert.equal(client.getQueryData(WEEK), "new");
  stop();
  client.clear();
});
