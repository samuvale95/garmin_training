/** Keeps the interaction log under the server's limit (`interactions.py`: 20 batches a
 * minute per user), so a burst of screens never meets a 429: the events wait in the queue
 * and leave in a later batch. */
export const SEND_WINDOW_MS = 61_000;
/** Below the server's 20: another tab or device may be sending too. */
export const SENDS_PER_WINDOW = 14;

export interface SendBudget {
  sent: number[];
  /** Set after a 429: nothing leaves before this moment. */
  pausedUntil: number;
}

export function emptyBudget(): SendBudget {
  return { sent: [], pausedUntil: 0 };
}

/** Milliseconds to wait before the next batch may leave (0: now). */
export function sendDelay(budget: SendBudget, now: number): number {
  const recent = budget.sent.filter((t) => now - t < SEND_WINDOW_MS);
  const window = recent.length >= SENDS_PER_WINDOW ? recent[recent.length - SENDS_PER_WINDOW] + SEND_WINDOW_MS - now : 0;
  return Math.max(0, window, budget.pausedUntil - now);
}

export function recordSend(budget: SendBudget, now: number): SendBudget {
  return { ...budget, sent: [...budget.sent.filter((t) => now - t < SEND_WINDOW_MS), now] };
}
