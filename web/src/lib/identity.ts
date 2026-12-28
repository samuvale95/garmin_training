"use client";

import { useGarminProfile, useGarminStatus, useStravaAthlete, useStravaStatus, useSettings } from "./queries";
import type { UserSettings } from "./types";

export type IdentitySource = "strava" | "garmin" | "local" | "none";

export interface AthleteIdentity {
  name: string | null;
  imageUrl: string | null;
  /** Where `name` came from -- what the profile card labels ("da Strava"). */
  source: IdentitySource;
}

function clean(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function useAthleteIdentity(): AthleteIdentity {
  const { data: stravaStatus } = useStravaStatus();
  const { data: garminStatus } = useGarminStatus();
  const { data: strava } = useStravaAthlete(stravaStatus?.connected ?? false);
  const { data: garmin } = useGarminProfile(garminStatus?.connected ?? false);
  const settings: UserSettings | undefined = useSettings().data;
  const manualName = clean(settings?.display_name);

  const stravaName = clean(strava?.name);
  const garminName = clean(garmin?.name);
  const name = manualName ?? stravaName ?? garminName;
  const source: IdentitySource = manualName ? "local" : stravaName ? "strava" : garminName ? "garmin" : "none";

  return {
    name,
    imageUrl: clean(strava?.image_url) ?? clean(garmin?.image_url),
    source,
  };
}
