"use client";

import type { ReactNode } from "react";
import { Button, EmptyState, ErrorState, LineArt, Skeleton, Stage } from "@/components/v2";
import { useIsOnline } from "@/lib/useOnline";
import s from "./states.module.css";

/** Mock-up `vuoto`: first day without a plan. One sentence, one drawing, one action
 * (into the plan questions of the first run). Oggi/Piano render it under their header. */
export function NoPlanState({ href = "/onboarding/obiettivo" }: { href?: string }) {
  return (
    <div className={s.fill}>
      <EmptyState
        art="vuoto"
        title="Ancora nessun piano"
        body="Dimmi per cosa corri e te lo preparo in un minuto."
        action={
          <Button href={href} data-track="state.no-plan.create">
            Crea il piano
          </Button>
        }
      />
    </div>
  );
}

/** Mock-up `caricamento`: the shape of a tab root while its data arrives (header, a
 * short card, a tall card). Skeletons sheen once per 1.4 s; static under reduced motion. */
export function ScreenSkeleton({ label = "Carico i tuoi dati" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} aria-busy="true">
      <div className={s.skHead}>
        <div>
          <Skeleton width={120} height={10} />
          <Skeleton width={190} height={24} />
        </div>
        <Skeleton width={36} height={36} radius={18} />
      </div>
      <div className={s.skCard}>
        <Skeleton height={60} radius={14} />
      </div>
      <div className={s.skCard}>
        <Skeleton width="40%" height={24} />
        <Skeleton width="70%" height={56} />
        <Skeleton height={110} radius={16} style={{ marginTop: 16 }} />
      </div>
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
      <LineArt name="offline" size={150} label="Senza rete: le modifiche partono quando torna la connessione" />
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
          ) : undefined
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
        body="Il piano è salvato. Riprovo da solo tra poco, oppure ricollega l'account."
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
export function AppErrorState({ title = "Qualcosa non è andato", body, onRetry, secondary }: { title?: string; body?: ReactNode; onRetry: () => void; secondary?: ReactNode }) {
  return (
    <div className={s.fill}>
      <ErrorState
        title={title}
        body={body ?? "I tuoi dati sono al sicuro. Riprova: se succede ancora, torna a Oggi."}
        actions={
          <>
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
 * checked. No measurable progress, so no percentage. Fades in only after 350 ms. */
export function AppStartStage({ inline = false }: { inline?: boolean }) {
  return (
    <div className={inline ? undefined : s.late}>
      <Stage inline={inline} kicker="Passo" steps={["Apro il tuo piano"]} step={0} progress={null} rig="run" title={["Corri", "con un", "piano"]} tag="che ti ascolta." />
    </div>
  );
}
