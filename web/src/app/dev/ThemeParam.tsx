"use client";

import { useEffect } from "react";
import { setThemePref, type ThemePref } from "@/lib/theme";

/** Dev-only: `?theme=carta|grafite|notte` forces the theme so fixtures can be screenshotted. */
export function ThemeParam(): null {
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("theme");
    if (t === "carta" || t === "grafite" || t === "notte") setThemePref(t as ThemePref);
  }, []);
  return null;
}
