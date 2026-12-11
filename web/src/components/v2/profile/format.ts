/** Formatting shared by the Profilo screens (Italian, tabular numbers). */

const IT = "it-IT";

/** 1284 -> "1.284"; 10.85 -> "10,9" with `decimals = 1`. */
export function formatNumber(value: number, decimals = 0): string {
  return new Intl.NumberFormat(IT, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: "always" }).format(value);
}

/** Seconds -> "21:48" or "1:41:20". */
export function formatRaceTime(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  const ss = String(sec).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function parseDay(iso: string): Date {
  // A bare YYYY-MM-DD is read as local midnight, not UTC (no off-by-one at night).
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso);
}

/** "3 ottobre" (adds the year when it is not the current one). */
export function formatDay(iso: string, today = new Date()): string {
  const d = parseDay(iso);
  const sameYear = d.getFullYear() === today.getFullYear();
  const text = d.toLocaleDateString(IT, sameYear ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" });
  // Italian writes the first of the month as an ordinal: "1° gennaio".
  return d.getDate() === 1 ? text.replace(/^1 /, "1° ") : text;
}

/** "lunedì" */
export function formatWeekday(iso: string): string {
  return parseDay(iso).toLocaleDateString(IT, { weekday: "long" });
}

/** "3 min fa", "2 ore fa", "ieri", "3 giorni fa". */
export function formatAgo(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "adesso";
  if (minutes < 60) return `${minutes} min fa`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "un'ora fa" : `${hours} ore fa`;
  const days = Math.round(hours / 24);
  return days === 1 ? "ieri" : `${days} giorni fa`;
}

export function initialOf(name: string | null | undefined): string {
  const first = (name ?? "").trim().charAt(0);
  return first ? first.toUpperCase() : "";
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
