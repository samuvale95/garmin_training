"use client";

import { Suspense, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Field } from "@/components/v2";
import { ScreenSkeleton } from "@/components/v2/global-states";
import { OnboardingFrame } from "@/components/v2/onboarding/OnboardingFrame";
import { apiPost, ApiError } from "@/lib/apiClient";
import { expireSession } from "@/lib/auth";
import { safeConnectionReturn } from "@/lib/settings";
import { useScreenReady } from "@/lib/useScreenReady";
import { useStoredForm } from "@/lib/storedForm";
import s from "@/components/v2/profile/profile.module.css";

type ConnectResult = { connected: boolean; mfa_required: boolean };

function ConnectGarminContent() {
  useScreenReady(true);
  const router = useRouter();
  const client = useQueryClient();
  const back = safeConnectionReturn(useSearchParams().get("from"), "/today");
  const emailForm = useStoredForm("garmin-email", "");
  const email = emailForm.value;
  const setEmail = emailForm.setValue;
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [mfa, setMfa] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit() {
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      const result = mfa
        ? await apiPost<ConnectResult>("/garmin/connect/mfa", { mfa_code: code })
        : await apiPost<ConnectResult>("/garmin/connect", { email: email.trim(), password });
      if (result.mfa_required) {
        setMfa(true);
        setPassword("");
        return;
      }
      if (!result.connected) throw new Error("Collegamento non riuscito");
      setCode("");
      setPassword("");
      await Promise.all([
        client.invalidateQueries({ queryKey: ["garmin"] }),
        client.invalidateQueries({ queryKey: ["body"] }),
      ]);
      router.replace(back);
    } catch (failure) {
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  // 401 is Passo's own sign-in; Garmin refusing the credentials answers 409.
  const expired = error instanceof ApiError && error.status === 401;
  const body = !error ? null : expired
    ? "La sessione è scaduta. Accedi di nuovo."
    : error instanceof ApiError && error.status === 409 && error.category === "auth_failed"
    ? mfa ? "Controlla il codice. Se è scaduto, richiedine uno nuovo." : "Controlla l’email e la password Garmin."
    : error instanceof ApiError && error.status === 429
      ? "Troppi tentativi. Attendi qualche minuto."
      : "Collegamento non riuscito.";

  return (
    <OnboardingFrame track="connect-garmin" title={mfa ? "Codice di verifica" : "Collega Garmin Connect"} back={back}
      lead={mfa ? "Inserisci il codice di sei cifre ricevuto da Garmin." : "Invia le sedute all’orologio e leggi le attività registrate."}>
      <form className={s.settingsForm} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        {mfa ? (
          <Field label="Codice di verifica" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
            required value={code} disabled={pending} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
        ) : (
          <>
            <Field label="Email Garmin" type="email" autoComplete="username" required value={email} disabled={pending}
              onChange={(event) => setEmail(event.target.value)} />
            <Field label="Password" type="password" autoComplete="current-password" required value={password} disabled={pending}
              onChange={(event) => setPassword(event.target.value)} />
          </>
        )}
        {body && <p className={s.alert} role="alert">{body}</p>}
        {expired && <Button variant="secondary" onClick={() => void expireSession()} data-track="connect-garmin.sign-in">Accedi</Button>}
        <Button type="submit" busy={pending} busyLabel={mfa ? "Verifico…" : "Collego…"}>{error ? "Riprova" : mfa ? "Verifica" : "Collega"}</Button>
        {mfa && <Button variant="ghost" disabled={pending} onClick={() => { setMfa(false); setCode(""); setError(null); }}>Richiedi un nuovo codice</Button>}
      </form>
    </OnboardingFrame>
  );
}

export default function ConnectGarminPage() {
  return <Suspense fallback={<ScreenSkeleton variant="forma" />}><ConnectGarminContent /></Suspense>;
}
