"use client";

import { useRef, useState } from "react";
import { useToast } from "@/components/v2";
import { hapticsEnabled, setHapticsEnabled } from "@/lib/haptics";
import { useUpdateSettings } from "@/lib/queries";
import type { UserSettingsPatch } from "@/lib/types";
import { setThemePref, useTheme } from "@/lib/theme";

export function useSettingsWrite() {
  const update = useUpdateSettings();
  const toast = useToast();
  const { pref } = useTheme();
  const working = useRef(false);
  const [failed, setFailed] = useState<UserSettingsPatch | null>(null);

  async function write(patch: UserSettingsPatch): Promise<boolean> {
    if (working.current) return false;
    working.current = true;
    setFailed(null);
    const previousHaptics = hapticsEnabled();
    if (patch.theme) setThemePref(patch.theme);
    if (patch.haptics !== undefined) setHapticsEnabled(patch.haptics);
    try {
      await update.mutateAsync(patch);
      toast.show("Impostazioni salvate.");
      return true;
    } catch {
      if (patch.theme) setThemePref(pref);
      if (patch.haptics !== undefined) setHapticsEnabled(previousHaptics);
      setFailed(patch);
      return false;
    } finally {
      working.current = false;
    }
  }

  return { write, error: failed !== null, failed, pending: update.isPending, retry: () => failed && write(failed) };
}
