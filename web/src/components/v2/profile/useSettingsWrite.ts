"use client";

import { useCallback } from "react";
import { setHapticsEnabled } from "@/lib/haptics";
import { useUpdateSettings } from "@/lib/queries";
import { setThemePref } from "@/lib/theme";
import type { ThemeSetting, UserSettingsPatch } from "@/lib/types";

/** Writes a settings change to this device first (theme and haptics apply at once,
 * localStorage keeps first paint right) and then to the server (`PATCH /settings`). */
export function useSettingsWrite() {
  const update = useUpdateSettings();
  const { mutate } = update;
  const write = useCallback(
    (patch: UserSettingsPatch) => {
      if (patch.theme) setThemePref(patch.theme as ThemeSetting);
      if (patch.haptics !== undefined) setHapticsEnabled(patch.haptics);
      mutate(patch);
    },
    [mutate],
  );
  return { write, error: update.isError, pending: update.isPending };
}
