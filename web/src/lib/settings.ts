"use client";

import { apiEndpoint } from "./apiClient";
import { getAccessToken } from "./auth";
import { safeReturnHref } from "./navigation";
import { useSettings } from "./queries";
import type { StravaStatus, UnitsSetting } from "./types";

export type DisplayUnits = UnitsSetting;
export type ConnectionStatus = StravaStatus;

export function connectionLabel(data: ConnectionStatus): string {
  return data.needs_reconnect ? "Da ricollegare" : data.connected ? "Collegato" : "Da collegare";
}

export function useDisplayUnits(): DisplayUnits {
  return useSettings().data?.units ?? "km";
}

export async function downloadSettingsFile(path: "/account/export" | "/plan/export", filename: string) {
  const token = await getAccessToken();
  const response = await fetch(apiEndpoint(path), {
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error("Export non disponibile");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeConnectionReturn(value: string | null, fallback = "/profile/collegamenti"): string {
  if (value && /^\/(?:shoes|forma\/(?:prontezza|corsa\/\d+))$/.test(value)) return value;
  return safeReturnHref(value, fallback);
}

export function withConnectionReturn(href: "/connect-garmin" | "/connect-strava", from: string): string {
  return `${href}?${new URLSearchParams({ from: safeConnectionReturn(from) })}`;
}
