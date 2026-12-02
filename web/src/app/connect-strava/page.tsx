"use client";
import { RunnerIcon as ScreenSymbol } from "@/components/Icons";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/Avatar";
import { PageHeader } from "@/components/PageHeader";
import { PrimaryButton, SlideUp, WordIn } from "@/components/motion/primitives";
import { useMountOnce } from "@/lib/motion";
import { useStravaAuthorize } from "@/lib/queries";
import { ApiError } from "@/lib/apiClient";
import { useScreenReady } from "@/lib/useScreenReady";

export default function ConnectStravaPage() {
  useScreenReady(true);
  const router = useRouter();
  const animate = useMountOnce("connect-strava");
  const authorize = useStravaAuthorize();
  const [error, setError] = useState<string | null>(null);

  async function handleAuthorize() {
    setError(null);
    try {
      const { authorize_url } = await authorize.mutateAsync();
      window.location.href = authorize_url;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Non sono riuscito ad avviare l'autorizzazione Strava.");
    }
  }

  return (
    <div className="page" data-width="reading" style={{ minHeight: "100dvh", paddingTop: 24, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <PageHeader backHref="/settings" />
        <Avatar size={30} />
      </div>

      <WordIn active={animate} as="h1" className="page-title" style={{ marginTop: 20 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />
        Collega Strava
      </WordIn>

      <SlideUp active={animate} delayMs={120} className="page-sub font-serif-italic" style={{ maxWidth: 340 }}>
        Strava è facoltativo: aggiunge attività e dati che puoi confrontare con il piano, anche se usi già Garmin.
      </SlideUp>

      <SlideUp active={animate} delayMs={220} style={{ marginTop: 22 }}>
        <ul className="list">
          <li>
            <div className="row" style={{ alignItems: "flex-start" }}>
              <div className="row-main">
                <span className="row-title">Colma le lacune del piano</span>
                <span className="row-meta">Le attività importate da Strava si affiancano alle sedute pianificate. Anche Garmin può fornire attività e dati degli allenamenti.</span>
              </div>
            </div>
          </li>
          <li>
            <div className="row" style={{ alignItems: "flex-start" }}>
              <div className="row-main">
                <span className="row-title">Sola lettura</span>
                <span className="row-meta">Non scrivo niente su Strava. Leggo solo le attività per confrontarle col piano.</span>
              </div>
            </div>
          </li>
        </ul>
      </SlideUp>

      {error && (
        <div className="notice" data-tone="danger" style={{ marginTop: 16 }} role="alert">
          <p>{error}</p>
        </div>
      )}

      <div style={{ flex: 1 }} />

      <SlideUp active={animate} delayMs={340} className="stack" style={{ paddingBottom: 24, paddingTop: 20 }}>
        <PrimaryButton data-track="connect-strava.handleauthorize" state={authorize.isPending ? "loading" : "idle"} onClick={handleAuthorize}>
          Autorizza Strava
        </PrimaryButton>
        <button data-track="connect-strava.router-push"
          type="button"
          onClick={() => router.push("/settings")}
          className="btn"
          data-variant="quiet"
          data-block
        >
          Non ora
        </button>
      </SlideUp>
    </div>
  );
}
