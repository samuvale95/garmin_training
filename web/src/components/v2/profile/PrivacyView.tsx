"use client";

import { useId, useState } from "react";
import { Button, Card, Field, Row, ScreenHeader, Sheet, Switch, useToast } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { warn as hapticWarn } from "@/lib/haptics";
import { useMounted } from "@/lib/hydration";
import { discardLegacyPlan, downloadLegacyPlan, legacyPlanStatus } from "@/lib/legacyPlan";
import { describeError } from "@/lib/errorText";
import { useCacheOwner, useDeleteAccount, useLeaveAccount, useResetAllLocalData } from "@/lib/queries";
import { downloadSettingsFile } from "@/lib/settings";
import { isTrackingEnabled, setTrackingEnabled } from "@/lib/tracker";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel, SaveError } from "./parts";
import s from "./profile.module.css";

const PHRASE = "ELIMINA";
const EXPORTS = {
  "/account/export": { label: "Scarica tutti i dati (JSON)", filename: "passo-dati.json" },
  "/plan/export": { label: "Scarica il piano (YAML)", filename: "passo-piano.yaml" },
} as const;
type ExportPath = keyof typeof EXPORTS;

export function PrivacyView({ initialDeleteOpen = false, back = "/profile" }: { initialDeleteOpen?: boolean; back?: string }) {
  useScreenReady(true);
  const toast = useToast();
  const resetLocal = useResetAllLocalData();
  const mounted = useMounted();
  const [trackingChoice, setTrackingChoice] = useState<boolean | null>(null);
  const tracking = trackingChoice ?? (mounted ? isTrackingEnabled() : true);
  const [exporting, setExporting] = useState<ExportPath | null>(null);
  const [failedExport, setFailedExport] = useState<ExportPath | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(initialDeleteOpen);
  const trackingId = useId();

  async function onExport(path: ExportPath) {
    setFailedExport(null);
    setExporting(path);
    try {
      await downloadSettingsFile(path, EXPORTS[path].filename);
      toast.show("File scaricato.");
    } catch {
      setFailedExport(path);
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Dati e privacy" back={back} />
      <Card>
        <CardLabel>Esportazioni</CardLabel>
        <div className={s.formActions}>
          {(Object.keys(EXPORTS) as ExportPath[]).map((path) => (
            <Button key={path} variant="secondary" icon="download" disabled={exporting !== null}
              busy={exporting === path} busyLabel="Preparo il file…" onClick={() => onExport(path)}>
              {EXPORTS[path].label}
            </Button>
          ))}
        </div>
        {failedExport && <SaveError onRetry={() => onExport(failedExport)}>Download non riuscito.</SaveError>}
      </Card>
      <Card variant="flat">
        <Row icon="eye" label={<span id={trackingId}>Aiutaci a migliorare l’app</span>}
          sub="Condividi dati sull’uso dell’app e sui tempi di risposta"
          trailing={<Switch checked={tracking} aria-labelledby={trackingId} onChange={(value) => {
            setTrackingEnabled(value);
            setTrackingChoice(value);
          }} />} />
        <Row icon="sync" label="Ripristina questo dispositivo" sub="Cancella i dati salvati qui"
          onClick={() => setConfirmReset(true)} />
        <Row icon="user" label="Account" href="/settings/account" />
      </Card>
      <Sheet open={confirmReset} title="Ripristinare il dispositivo?" onClose={() => setConfirmReset(false)}
        footer={<Button onClick={() => { resetLocal(); window.location.assign("/"); }}>Ripristina</Button>}>
        <p className={s.sheetText}>Cancella le cache e le preferenze dell’account su questo dispositivo. Accesso, tema, movimento ed eventuali copie di vecchi piani restano disponibili.</p>
      </Sheet>
      <DeleteAccountSheet open={deleteOpen} onClose={() => setDeleteOpen(false)} />
    </div>
  );
}

export function AccountView() {
  useScreenReady(true);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [confirmDownload, setConfirmDownload] = useState(false);
  const leave = useLeaveAccount();
  const owner = useCacheOwner();
  const oldPlan = logoutOpen && legacyPlanStatus(localStorage, owner) === "owned";

  async function logout(discard = false) {
    setLogoutError(false);
    setSigningOut(true);
    try {
      if (discard && legacyPlanStatus(localStorage, owner) === "owned") discardLegacyPlan(localStorage);
      await leave();
    } catch {
      setLogoutError(true);
      setSigningOut(false);
    }
  }

  function closeLogout() {
    if (signingOut) return;
    setLogoutOpen(false);
    setLogoutError(false);
    setConfirmDownload(false);
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Account" back="/settings" />
      <Card variant="flat">
        <Row icon="logout" label="Esci" onClick={() => setLogoutOpen(true)} />
        <Row icon="trash" label={<span className={s.warnText}>Elimina l’account</span>} onClick={() => setDeleteOpen(true)} />
      </Card>
      <Sheet open={logoutOpen} title="Uscire da Passo?" onClose={closeLogout}
        footer={<div className={s.sheetActions}>
          {oldPlan ? (
            <>
              {confirmDownload ? (
                <Button busy={signingOut} busyLabel="Esco…" onClick={() => void logout(true)}>Ho salvato il file, esci</Button>
              ) : (
                <Button icon="download" disabled={signingOut} onClick={() => {
                  downloadLegacyPlan(localStorage, owner);
                  setConfirmDownload(true);
                }}>Scarica la copia</Button>
              )}
              <Button variant="secondary" disabled={signingOut} onClick={() => void logout(true)}>Elimina la copia ed esci</Button>
            </>
          ) : <Button busy={signingOut} busyLabel="Esco…" onClick={() => void logout()}>{logoutError ? "Riprova" : "Esci"}</Button>}
          <Button variant="ghost" disabled={signingOut} onClick={closeLogout}>Annulla</Button>
        </div>}>
        <p className={s.sheetText}>Dovrai accedere di nuovo per aprire il tuo piano.</p>
        {oldPlan && <p className={s.sheetText}>Su questo dispositivo c’è una copia di un vecchio piano. Scegli se scaricarla o eliminarla prima di uscire.</p>}
        {confirmDownload && <p className={s.sheetText}>Controlla che il file sia stato scaricato. Quando confermi l’uscita, la copia nel browser viene eliminata.</p>}
        {logoutError && <p className={s.alert} role="alert">Non riesco a chiudere la sessione.</p>}
      </Sheet>
      <DeleteAccountSheet open={deleteOpen} onClose={() => setDeleteOpen(false)} />
    </div>
  );
}

function DeleteAccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const del = useDeleteAccount();
  const owner = useCacheOwner();
  const oldPlan = open && legacyPlanStatus(localStorage, owner) === "owned";
  const [phrase, setPhrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ready = phrase.trim().toUpperCase() === PHRASE;

  function close() {
    if (del.isPending) return;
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
      onError: (err) => {
        setError(
          err instanceof ApiError && err.code === "conferma_errata"
            ? `La parola non corrisponde. Scrivi ${PHRASE}.`
            : describeError(err, "Non sono riuscito a eliminare l’account. Riprova.").message,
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
            {error ? "Riprova" : "Elimina per sempre"}
          </Button>
          <Button variant="ghost" disabled={del.isPending} onClick={close} data-track="privacy.delete-cancel">
            Annulla
          </Button>
        </div>
      }
    >
      <p className={s.sheetText}>Cancello piani, check-in e storico da Passo e scollego orologio e Strava. Gli allenamenti già inviati restano sul calendario Garmin. Le corse restano sul tuo orologio e su Strava. Non si torna indietro.</p>
      {oldPlan && (
        <>
          <p className={s.sheetText}>La copia locale del vecchio piano verrà eliminata da questo browser. Se vuoi conservarla, scaricala prima di confermare.</p>
          <Button variant="secondary" icon="download" onClick={() => downloadLegacyPlan(localStorage, owner)}>Scarica la copia locale</Button>
        </>
      )}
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
