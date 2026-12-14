"use client";

import { useId, useState } from "react";
import { Button, Card, Field, Row, ScreenHeader, Sheet, Switch, useToast } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { DEV_TEST_LOGIN, devTestUserId } from "@/lib/devTestUser";
import { signOut } from "@/lib/auth";
import { warn as hapticWarn } from "@/lib/haptics";
import { useMounted } from "@/lib/hydration";
import { downloadEnrichedPlanYaml } from "@/lib/planYaml";
import { useDeleteAccount, usePlanQuery, useResetAllLocalData } from "@/lib/queries";
import { isTrackingEnabled, setTrackingEnabled } from "@/lib/tracker";
import { useScreenReady } from "@/lib/useScreenReady";
import s from "./profile.module.css";

const PHRASE = "ELIMINA";

/** Privacy e account (mock-up `privacy` + sheet `elimina`): export, links, usage log,
 * local reset, sign out, delete the account. */
export function PrivacyView({ initialDeleteOpen = false }: { initialDeleteOpen?: boolean }) {
  useScreenReady(true);
  const toast = useToast();
  const { data: plan } = usePlanQuery();
  const resetLocal = useResetAllLocalData();
  const mounted = useMounted();
  const [trackingChoice, setTrackingChoice] = useState<boolean | null>(null);
  const tracking = trackingChoice ?? (mounted ? isTrackingEnabled() : true);
  const [exporting, setExporting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const del = useDeleteAccount();
  const isTestUser = DEV_TEST_LOGIN && mounted && devTestUserId() !== null;
  const [deleteOpen, setDeleteOpen] = useState(initialDeleteOpen);
  const trackingId = useId();

  async function onExport() {
    if (!plan) return;
    setExporting(true);
    setError(null);
    try {
      await downloadEnrichedPlanYaml();
      toast.show("File scaricato.");
    } catch {
      setError("Non sono riuscito a preparare il file. Riprova.");
    } finally {
      setExporting(false);
    }
  }

  function onReset() {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    resetLocal();
    // Hard navigation: every bit of in-memory state starts again from scratch.
    window.location.href = "/";
  }

  async function onSignOut() {
    setSigningOut(true);
    setError(null);
    try {
      await signOut();
      resetLocal();
      window.location.href = "/login";
    } catch {
      setError("Non sono riuscito a uscire. Riprova.");
      setSigningOut(false);
    }
  }

  function onDeleteTestUser() {
    setError(null);
    del.mutate(PHRASE, {
      onSuccess: async () => {
        try {
          await signOut();
        } finally {
          window.location.href = "/login";
        }
      },
      onError: () => setError("Non sono riuscito a eliminare l'utente di prova. Riprova."),
    });
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Privacy e account" back="/profile" />
      <Card variant="flat">
        <Row
          icon="download"
          label="Esporta il piano"
          sub={plan ? (exporting ? "Preparo il file…" : "Un file YAML con sedute, storico e carichi") : "Nessun piano da esportare"}
          onClick={plan && !exporting ? onExport : undefined}
          chevron={false}
          data-track="privacy.export"
        />
        <Row icon="link" label="Collegamenti" sub="Orologio e Strava" href="/profile/collegamenti" data-track="privacy.links" />
        <Row
          icon="eye"
          label={<span id={trackingId}>Aiutaci a migliorare l&apos;app</span>}
          sub="Registro dove tocchi e dove l'app è lenta, mai quello che scrivi"
          trailing={
            <Switch
              checked={tracking}
              aria-labelledby={trackingId}
              onChange={(v) => {
                setTrackingEnabled(v);
                setTrackingChoice(v);
              }}
              data-track="privacy.tracking"
            />
          }
        />
        <Row
          icon="sync"
          label={confirmReset ? "Tocca di nuovo per cancellare" : "Ripristina questo dispositivo"}
          sub={confirmReset ? "Cancello cache e preferenze qui. Piano e account restano sul server." : "Cache e preferenze locali"}
          onClick={onReset}
          chevron={false}
          data-track={confirmReset ? "privacy.reset-confirm" : "privacy.reset"}
        />
        <Row icon="logout" label={signingOut ? "Esco…" : "Esci"} onClick={signingOut ? undefined : onSignOut} chevron={false} data-track="privacy.sign-out" />
      </Card>
      {error && (
        <p className={`${s.alert} ${s.alertPad}`} role="alert">
          {error}
        </p>
      )}

      {isTestUser && (
        <Card variant="flat">
          <Row
            icon="trash"
            label={del.isPending ? "Elimino…" : "Esci ed elimina utente di prova"}
            sub="Solo sviluppo: cancella i dati di questo utente e chiude la sessione"
            onClick={del.isPending ? undefined : onDeleteTestUser}
            chevron={false}
            data-track="privacy.delete-test-user"
          />
        </Card>
      )}
      <Card variant="flat">
        <Row icon="trash" label={<span className={s.warnText}>Elimina l&apos;account</span>} onClick={() => setDeleteOpen(true)} data-track="privacy.delete-open" />
      </Card>
      <p className={s.foot}>Leggo solo quello che serve al piano. Niente pubblicità, niente dati venduti.</p>

      <DeleteAccountSheet open={deleteOpen} onClose={() => setDeleteOpen(false)} />
    </div>
  );
}

function DeleteAccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const del = useDeleteAccount();
  const [phrase, setPhrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ready = phrase.trim().toUpperCase() === PHRASE;

  function close() {
    setPhrase("");
    setError(null);
    onClose();
  }

  function onDelete(e: React.MouseEvent<HTMLButtonElement>) {
    if (!ready) {
      setError(`Scrivi ${PHRASE} per confermare.`);
      hapticWarn(e.currentTarget);
      return;
    }
    setError(null);
    del.mutate(PHRASE, {
      onSuccess: async () => {
        try {
          await signOut();
        } finally {
          window.location.href = "/login";
        }
      },
      onError: (err) => {
        setError(
          err instanceof ApiError && err.status === 409
            ? "Sei l'unico admin: non posso eliminare questo account."
            : err instanceof ApiError && err.status === 422
              ? `La parola non corrisponde. Scrivi ${PHRASE}.`
              : "Non sono riuscito a eliminare l'account. Riprova.",
        );
      },
    });
  }

  return (
    <Sheet
      open={open}
      onClose={close}
      title="Eliminare l'account?"
      track="privacy.delete-sheet"
      footer={
        <div className={s.sheetActions}>
          <Button variant="secondary" className={s.danger} busy={del.isPending} busyLabel="Elimino…" disabled={!ready} disabledReason="frase_mancante" onClick={onDelete} data-track="privacy.delete-confirm">
            Elimina per sempre
          </Button>
          <Button variant="ghost" onClick={close} data-track="privacy.delete-cancel">
            Annulla
          </Button>
        </div>
      }
    >
      <p className={s.sheetText}>Cancello piani, check-in e storico da Passo e scollego orologio e Strava. Le corse restano sul tuo orologio e su Strava. Non si torna indietro.</p>
      <Field
        label={`Scrivi ${PHRASE} per confermare`}
        value={phrase}
        onChange={(e) => setPhrase(e.target.value)}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        error={error}
      />
    </Sheet>
  );
}
