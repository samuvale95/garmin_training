/** Haptics (D6): `tick()` for slider/chart detents, `confirm()` for a save, `warn()` for a
 * blocked move. Feature-detected `navigator.vibrate`; never any sound. Where vibration is
 * unsupported (iOS Safari, desktop) an optional element gets a tiny visual recoil instead,
 * skipped under reduced motion. The on/off setting (Impostazioni › Vibrazione) is stored
 * locally here; W1-U mirrors it to the server `/settings`. */

const STORAGE_KEY = "passo-haptics";

const PATTERNS = {
  tick: 8,
  confirm: [10, 40, 14],
  warn: [30, 30, 30],
} as const;

type Kind = keyof typeof PATTERNS;

export function hapticsSupported(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
}

export function hapticsEnabled(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setHapticsEnabled(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    /* storage unavailable: the default (on) stays */
  }
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Visual fallback: transform only, WAAPI so it never fights the element's own CSS.
function recoil(el: Element, kind: Kind): void {
  if (reducedMotion() || typeof (el as HTMLElement).animate !== "function") return;
  const target = el as HTMLElement;
  if (kind === "warn") {
    target.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(-3px)" }, { transform: "translateX(3px)" }, { transform: "translateX(-2px)" }, { transform: "translateX(0)" }],
      { duration: 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    );
  } else {
    target.animate([{ transform: "scale(1)" }, { transform: kind === "tick" ? "scale(0.98)" : "scale(0.96)" }, { transform: "scale(1)" }], {
      duration: kind === "tick" ? 100 : 160,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
    });
  }
}

function fire(kind: Kind, el?: Element | null): void {
  if (typeof window === "undefined" || !hapticsEnabled()) return;
  if (hapticsSupported()) {
    try {
      if (navigator.vibrate(PATTERNS[kind] as number | number[])) return;
    } catch {
      /* fall through to the visual recoil */
    }
  }
  if (el) recoil(el, kind);
}

/** A detent passed (slider step, chart bar). */
export function tick(el?: Element | null): void {
  fire("tick", el);
}

/** Something was saved. */
export function confirm(el?: Element | null): void {
  fire("confirm", el);
}

/** A move was blocked. */
export function warn(el?: Element | null): void {
  fire("warn", el);
}

export const haptics = { tick, confirm, warn, supported: hapticsSupported, enabled: hapticsEnabled, setEnabled: setHapticsEnabled };
