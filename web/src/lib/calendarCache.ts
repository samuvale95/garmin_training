/** The cached views of the Garmin calendar, and how they are dropped after a write.
 *
 * Invalidating in memory is not enough: the persister writes to localStorage with a delay,
 * so a page loaded right after a move restores the old calendar as if it were fresh. The
 * time of the last write is therefore also kept, synchronously, next to the cache. */
import type { QueryClient } from "@tanstack/query-core";

export const CALENDAR_WRITTEN_KEY = "passo-calendar-written";

const CALENDAR_KEYS = [["garmin", "workouts"], ["garmin", "workout-session"]] as const;

type MarkStorage = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): MarkStorage | null {
  return typeof window === "undefined" ? null : window.localStorage;
}

/** Call before a calendar write, so that a page closed while it runs does not trust what it kept. */
export function markCalendarWritten(storage: MarkStorage | null = browserStorage()): void {
  try {
    storage?.setItem(CALENDAR_WRITTEN_KEY, String(Date.now()));
  } catch {
    // Full or blocked storage: the cache cannot be persisted either.
  }
}

/** After a write: reads already in flight may carry the old calendar, so they are cancelled
 * before everything is marked stale and the views on screen are read again. */
export async function refreshCalendar(queryClient: QueryClient, storage: MarkStorage | null = browserStorage()): Promise<void> {
  markCalendarWritten(storage);
  await Promise.all(CALENDAR_KEYS.map((queryKey) => queryClient.cancelQueries({ queryKey })));
  await Promise.all([
    ...CALENDAR_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    queryClient.invalidateQueries({ queryKey: ["plan-diff"] }),
  ]);
}

/** Once the persisted cache is back: whatever was read before the last write is stale. */
export async function invalidateRestoredCalendar(queryClient: QueryClient, storage: MarkStorage | null = browserStorage()): Promise<void> {
  const writtenAt = Number(storage?.getItem(CALENDAR_WRITTEN_KEY) ?? 0);
  if (!writtenAt) return;
  await Promise.all(CALENDAR_KEYS.map((queryKey) =>
    queryClient.invalidateQueries({ queryKey, predicate: (query) => query.state.dataUpdatedAt <= writtenAt })
  ));
}
