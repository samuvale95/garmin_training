"use client";

import { useEffect, useRef } from "react";
import { setHapticsEnabled, hapticsEnabled } from "@/lib/haptics";
import { useSettings } from "@/lib/queries";
import { setThemePref, useTheme } from "@/lib/theme";

/** Server settings win over this device's copy (D1/D9): when `/settings` answers with a
 * theme or a haptics choice that differs from localStorage, apply the server value. Only
 * reacts to a *new server answer* (its update time), so a change made on this screen,
 * which writes both sides, never bounces back.
 *
 * Mounted by the Profilo and Impostazioni screens; for a sync on every app start it
 * belongs app-wide (AppShell, owned by W0) — see the W1-U report. Renders nothing. */
export function SettingsSync(): null {
  const { data, dataUpdatedAt, isFetchedAfterMount } = useSettings();
  const { pref } = useTheme();
  const seen = useRef(0);

  useEffect(() => {
    // A cached answer restored from storage is not the server's word yet.
    if (!data || !isFetchedAfterMount || dataUpdatedAt === seen.current) return;
    seen.current = dataUpdatedAt;
    if (data.theme !== pref) setThemePref(data.theme);
    if (data.haptics !== hapticsEnabled()) setHapticsEnabled(data.haptics);
  }, [data, dataUpdatedAt, isFetchedAfterMount, pref]);

  return null;
}
