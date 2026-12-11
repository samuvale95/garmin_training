"use client";

import { useState } from "react";
import { Button, Card, Icon, LineArt, Row } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { useGarminStatus, useStravaAuthorize, useStravaStatus } from "@/lib/queries";
import { OnboardingFrame } from "./OnboardingFrame";
import s from "./onboarding.module.css";

/** Where /connect-strava/callback goes once Strava answers (the redirect URI is fixed
 * server-side, so the flow remembers it here). */
export const STRAVA_RETURN_KEY = "passo-strava-return";

export interface StravaConnectProps {
  sub?: string;
  back?: string;
  /** "Più tardi" / "Non ora". */
  onLater: () => void;
  laterLabel?: string;
  /** Route to land on after the Strava consent screen. */
  returnTo: string;
  track: string;
  /** Dev fixtures: statuses instead of the live queries. */
  fixture?: { watch: boolean; strava: boolean };
}

/** Mock-up `strava` ("Anche Strava?"): optional, read-only. Shows both connections and
 * starts the Strava OAuth flow (GET /strava/authorize). */
export function StravaConnect({ sub, back, onLater, laterLabel = "Più tardi", returnTo, track, fixture }: StravaConnectProps) {
  const garmin = useGarminStatus();
  const strava = useStravaStatus();
  const authorize = useStravaAuthorize();
  const [error, setError] = useState<string | null>(null);
  const watchOn = fixture ? fixture.watch : garmin.data?.connected;
  const stravaOn = fixture ? fixture.strava : strava.data?.connected;

  async function start() {
    setError(null);
    try {
      const { authorize_url } = await authorize.mutateAsync();
      try {
        localStorage.setItem(STRAVA_RETURN_KEY, returnTo);
      } catch {
        /* the callback falls back to the profile */
      }
      window.location.href = authorize_url;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Non riesco ad aprire Strava. Riprova.");
    }
  }

  const state = (on: boolean | undefined) => (on === undefined ? "…" : on ? <span className="t-ok">Collegato</span> : "Non collegato");

  return (
    <OnboardingFrame
      track={track}
      sub={sub}
      back={back}
      art={<LineArt name="avvio" size={120} className={s.doodle} />}
      title="Anche Strava?"
      lead="Facoltativo. Mi serve per contare i km delle scarpe e confrontare le corse. Leggo soltanto, non scrivo nulla."
      foot={
        <>
          {error && (
            <p className={s.formError} role="alert">
              <Icon name="alert" size={16} />
              {error}
            </p>
          )}
          {stravaOn ? (
            <Button data-track={`${track}.next`} onClick={onLater}>
              Avanti
            </Button>
          ) : (
            <>
              <Button variant="secondary" data-track={`${track}.connect`} busy={authorize.isPending} busyLabel="Apro Strava…" onClick={start}>
                Collega Strava
              </Button>
              <Button variant="ghost" data-track={`${track}.later`} onClick={onLater}>
                {laterLabel}
              </Button>
            </>
          )}
        </>
      }
    >
      <Card variant="flat" inset className={s.cardGap}>
        <Row icon="watch" label="Orologio" value={state(watchOn)} />
        <Row icon="link" label="Strava" value={state(stravaOn)} />
      </Card>
    </OnboardingFrame>
  );
}
