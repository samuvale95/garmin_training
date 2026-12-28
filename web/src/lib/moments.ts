/** The few moments worth a pause (first session, a session done) are shown once. */
const PREFIX = "passo-moment:";

export function momentSeen(key: string): boolean {
  try {
    return window.localStorage.getItem(PREFIX + key) === "1";
  } catch {
    // Without storage it could not be shown only once: better not at all.
    return true;
  }
}

export function markMoment(key: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, "1");
  } catch {}
}
