"use client";

import { expireSession } from "@/lib/auth";
import type { ReactNode } from "react";
import { Button, EmptyState, ErrorState, LineArt, Skeleton, Stage } from "@/components/v2";
import { TodaySkeleton } from "@/components/v2/oggi/TodaySkeleton";
import { ApiError } from "@/lib/apiClient";
import { useWaitElapsed } from "@/lib/motion";
import { useIsOnline } from "@/lib/useOnline";
import s from "./states.module.css";

/** Mock-up `vuoto`: first day without a plan. One sentence, one drawing, one action
 * (into the plan questions of the first run). Oggi/Piano render it under their header. */
export function NoPlanState({ href = "/week/programs" }: { href?: string }) {
  return (
    <div className={s.fill}>
      <EmptyState
        art="vuoto"
        title="Ancora nessun piano"
        body="Crea o importa le sedute per vederle nel calendario."
        action={
          <Button href={href} data-track="state.no-plan.create">
            Apri Programmi
          </Button>
        }
      />
    </div>
  );
}

/** Mock-up `caricamento`: the shape of a tab root while its data arrives (header, a
 * short card, a tall card). The static placeholder reserves space immediately. */
export function ScreenSkeleton({ label = "Carico i tuoi dati", variant = "today" }: { label?: string; variant?: "today" | "week" | "forma" }) {
  const week = variant === "week";
  const today = variant === "today";
  return (
    <div className="ui-loading-placeholder" data-variant={variant} role="status" aria-label={label}>
      <div className={s.skHead}>
        <div>
          <Skeleton width={120} height={10} />
          <Skeleton width={190} height={24} />
        </div>
        <Skeleton width={week ? 96 : 44} height={44} radius={22} />
      </div>
      {!today && (
        <div className={s.skCard}>
          <Skeleton height={110} radius={14} />
        </div>
      )}
      {today ? (
        <TodaySkeleton />
      ) : week ? (
        <div className={s.skCard}>
          {Array.from({ length: 7 }, (_, index) => (
            <div className={s.skRow} key={index}>
              <Skeleton width={34} height={36} />
              <Skeleton width={46} height={46} radius={15} />
              <Skeleton width="58%" height={16} />
            </div>
          ))}
        </div>
      ) : (
        <div className={s.skCard}>
          <Skeleton width="40%" height={14} />
          <Skeleton width="70%" height={28} />
          <Skeleton height={174} radius={16} style={{ marginTop: 16 }} />
        </div>
      )}
    </div>
  );
}

/** Mock-up `offline`: under the last saved content, the umbrella runner says the rest
 * waits for the network. Renders nothing while online. */
export function OfflineNote({ force = false }: { force?: boolean }) {
  const online = useIsOnline();
  if (online && !force) return null;
  return (
    <div className={s.offlineArt}>
      <LineArt name="offline" size={150} label="Senza rete. Stai vedendo i dati salvati." />
    </div>
  );
}

/** Offline with nothing saved to show. */
export function OfflineState({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className={s.fill}>
      <EmptyState
        art="offline"
        title="Senza rete"
        body="Non ho ancora dati salvati per questa schermata. Appena torna la connessione li scarico."
        action={
          onRetry ? (
            <Button variant="secondary" data-track="state.offline.retry" onClick={onRetry}>
              Riprova
            </Button>
          ) : <Button variant="secondary" href="/today" data-track="state.offline.today">Vai a Oggi</Button>
        }
      />
    </div>
  );
}

/** Mock-up `errore`: the watch cannot be read. What happened, what is safe, two ways
 * out (retry, reconnect the account). */
export function WatchErrorState({ onRetry, reconnectHref = "/connect-garmin" }: { onRetry: () => void; reconnectHref?: string }) {
  return (
    <div className={s.fill}>
      <ErrorState
        title="Non riesco a leggere l'orologio"
        body="L’orologio non ha risposto. Riprova o ricollega l’account."
        actions={
          <>
            <Button data-track="state.watch-error.retry" onClick={onRetry}>
              Riprova
            </Button>
            <Button variant="ghost" href={reconnectHref} data-track="state.watch-error.reconnect">
              Ricollega l&apos;orologio
            </Button>
          </>
        }
      />
    </div>
  );
}

/** Generic failure with a retry (route error boundary, failed screens). */
export function AppErrorState({ title = "Caricamento interrotto", body, error, onRetry, secondary }: {
  title?: string;
  body?: ReactNode;
  error?: unknown;
  onRetry: () => void;
  secondary?: ReactNode;
}) {
  const online = useIsOnline();
  const cause = !online
    ? "Controlla la connessione e riprova."
    : error instanceof ApiError && error.status === 401
      ? "La sessione è scaduta. Accedi di nuovo."
      : error instanceof ApiError && error.status === 429
        ? "Troppe richieste. Attendi qualche minuto."
        : error instanceof Error && error.name === "TimeoutError"
          ? "Il servizio sta impiegando troppo tempo a rispondere."
          : "Il servizio non è riuscito a caricare questa schermata.";
  return (
    <div className={s.fill}>
      <ErrorState
        title={title}
        body={body ?? cause}
        actions={
          <>
            {error instanceof ApiError && error.status === 401 && (
              <Button data-track="state.error.sign-in" onClick={() => void expireSession()}>
                Accedi
              </Button>
            )}
            <Button data-track="state.error.retry" onClick={onRetry}>
              Riprova
            </Button>
            {secondary}
          </>
        }
      />
    </div>
  );
}

/** Mock-up `avvio`: the app-start loader while the session and the first answers are
 * checked. No measurable progress, so no percentage. */
export function AppStartStage({ inline = false }: { inline?: boolean }) {
  const elapsed = useWaitElapsed(350);
  if (!inline && !elapsed) return <ScreenSkeleton label="Apro il tuo piano" />;
  return (
    <Stage inline={inline} kicker="Passo" steps={["Apro il tuo piano"]} step={0} progress={null} rig="run" />
  );
}
