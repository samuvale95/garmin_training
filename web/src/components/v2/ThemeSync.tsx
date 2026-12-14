"use client";

import { useEffect } from "react";
import { applyTheme, useTheme } from "@/lib/theme";

/** Keeps <html data-theme> in step with the preference after the inline bootstrap:
 * follows the system while on `auto`, and changes made in other tabs. Mounted once in
 * the root layout. */
export function ThemeSync(): null {
  const { theme } = useTheme();
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  return null;
}
