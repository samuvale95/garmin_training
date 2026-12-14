"use client";

import { useCallback, useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY } from "./themeBootstrap";

export { THEME_STORAGE_KEY };

/** The three themes (D1) and the user's preference, which adds `auto`
 * (carta when the system is light, grafite when it is dark). */
export type Theme = "carta" | "grafite" | "notte";
export type ThemePref = "auto" | Theme;

export const THEMES: readonly Theme[] = ["carta", "grafite", "notte"];
export const THEME_PREFS: readonly ThemePref[] = ["auto", "carta", "grafite", "notte"];

const CHANGE_EVENT = "passo-theme-change";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function isPref(value: unknown): value is ThemePref {
  return typeof value === "string" && (THEME_PREFS as readonly string[]).includes(value);
}

function readPref(): ThemePref {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isPref(stored) ? stored : "auto";
  } catch {
    return "auto";
  }
}

function systemIsDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(pref: ThemePref, dark: boolean): Theme {
  if (pref === "auto") return dark ? "grafite" : "carta";
  return pref;
}

function subscribe(callback: () => void): () => void {
  const mql = window.matchMedia(DARK_QUERY);
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) callback();
  };
  mql.addEventListener("change", callback);
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    mql.removeEventListener("change", callback);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

// One string snapshot (pref|theme) so useSyncExternalStore compares by value.
function getSnapshot(): string {
  const pref = readPref();
  return `${pref}|${resolveTheme(pref, systemIsDark())}`;
}

function getServerSnapshot(): string {
  return "auto|carta";
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (root.getAttribute("data-theme") !== theme) root.setAttribute("data-theme", theme);
  // The browser chrome follows the ground colour of the active theme.
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
  if (bg) document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", bg));
}

/** Sets the theme preference (localStorage now; W1-U also syncs it to `/settings`). */
export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === "auto") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    /* private mode: the attribute below still switches the current page */
  }
  applyTheme(resolveTheme(pref, systemIsDark()));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Current preference, resolved theme and a setter. Re-renders on system light/dark
 * changes (for `auto`) and on changes made in another tab. */
export function useTheme(): { pref: ThemePref; theme: Theme; setPref: (pref: ThemePref) => void } {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [pref, theme] = snapshot.split("|") as [ThemePref, Theme];
  const setPref = useCallback((next: ThemePref) => setThemePref(next), []);
  return { pref, theme, setPref };
}
