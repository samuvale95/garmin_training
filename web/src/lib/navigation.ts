import type { IconName } from "@/components/v2/Icon";

/** The three destinations (D7), always in this order. */
export const PRIMARY_NAV = [
  { href: "/today", label: "Oggi", icon: "oggi" },
  { href: "/week", label: "Piano", icon: "piano" },
  { href: "/forma", label: "Forma", icon: "forma" },
] as const satisfies readonly { href: string; label: string; icon: IconName }[];

export type PrimaryHref = (typeof PRIMARY_NAV)[number]["href"];

/** Which destination owns a route, so details and flows keep their tab lit: a planned
 * session and the plan flows belong to Piano, runs/analysis/coach to Forma, food to Oggi.
 * Null for the profile/settings area. Legacy v1 routes are mapped to where D7 moves them. */
export function sectionOf(pathname: string): PrimaryHref | null {
  const starts = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (starts("/today") || starts("/nutrition") || starts("/body/fuel") || starts("/body/conflict")) return "/today";
  if (starts("/forma") || starts("/activities") || starts("/body") || starts("/coach") || starts("/summary") || starts("/progress")) return "/forma";
  if (starts("/week") || starts("/session") || starts("/workout") || starts("/import") || starts("/diff") || starts("/sync") || starts("/confirm-deletions") || starts("/watch-sync") || starts("/rate-limit") || starts("/settings/goal")) return "/week";
  return null;
}

export function isPrimaryActive(pathname: string, href: string): boolean {
  return sectionOf(pathname) === href;
}

/** Routes that show the phone tab bar: the three destinations and their top-level
 * sub-sections. Everything else is a detail or a flow with its own way back. */
export function isPrimaryRoute(pathname: string): boolean {
  return ["/today", "/week", "/week/programs", "/week/goals", "/forma", "/forma/corse"].includes(pathname);
}

/** Entry and connection screens that run outside the app's frame. */
export function isBareRoute(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname.startsWith("/connect-garmin") ||
    pathname.startsWith("/connect-strava") ||
    // First run (W1-A) and its dev fixtures.
    pathname === "/onboarding" ||
    pathname.startsWith("/onboarding/") ||
    pathname === "/dev/screens/a"
  );
}

/** Only local workspace pages can be return destinations. */
export function safeReturnHref(value: string | null, fallback = "/week"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f]/.test(value)) return fallback;
  try {
    const url = new URL(value, "https://passo.local");
    const allowed = ["/today", "/week", "/week/programs", "/week/goals", "/forma", "/forma/corse", "/profile", "/activities", "/body", "/nutrition", "/settings"];
    return url.origin === "https://passo.local" && (allowed.includes(url.pathname) || /^\/week\/(?:programs|goals)(?:\/[a-zA-Z0-9_-]+)*$/.test(url.pathname) || /^\/(?:profile|settings)\/[a-z0-9-]+$/.test(url.pathname)) ? `${url.pathname}${url.search}` : fallback;
  } catch { return fallback; }
}

export function withReturnTo(href: string, from: string): string {
  const url = new URL(href, "https://passo.local");
  url.searchParams.set("from", safeReturnHref(from));
  return `${url.pathname}${url.search}${url.hash}`;
}
