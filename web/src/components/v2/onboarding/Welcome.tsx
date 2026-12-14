"use client";

import { useState } from "react";
import { Button, Fiato, Icon } from "@/components/v2";
import { DEV_TEST_LOGIN, signInAsNewTestUser } from "@/lib/devTestUser";
import { signInDev, signInWithGoogle } from "@/lib/auth";
import s from "./onboarding.module.css";

/** Google "G" as a single-colour mark (follows the button's text colour, as in the
 * mock-up), so no brand hex leaves the token block. */
function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M21.8 10.2H12v3.9h5.6c-.5 2.5-2.7 4.1-5.6 4.1a6.2 6.2 0 1 1 4-11l2.9-2.8A10.2 10.2 0 1 0 22 12c0-.6-.1-1.2-.2-1.8z" />
    </svg>
  );
}

/** Mock-up `benvenuto`: Fiato introduces the app; one action. */
export function Welcome() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const devLogin = DEV_TEST_LOGIN;

  async function signIn() {
    setError(null);
    setPending(true);
    try {
      await signInWithGoogle();
    } catch {
      setError("Accesso non riuscito. Riprova.");
      setPending(false);
    }
  }

  return (
    <div className={s.screen}>
      <div className={`${s.welcome} ${s.body}`}>
        <Fiato mood="facile" size={240} label="Fiato, la mascotte di Passo, sorride" />
        <h1 className={`t-disp ${s.welcomeTitle}`}>Passo</h1>
        <p className={`t-ser ${s.welcomeTag}`}>
          Il piano che corre
          <br />
          con te.
        </p>
        <p className={s.welcomeLead}>Si adatta a come dormi, a come stai e a quello che hai davvero corso.</p>
      </div>
      <div className={s.foot}>
        {error && (
          <p className={s.formError} role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}
        <Button data-track="login.google" busy={pending} busyLabel="Apro Google…" onClick={signIn}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
            <GoogleMark />
            Continua con Google
          </span>
        </Button>
        {devLogin && (
          <Button variant="ghost" data-track="login.dev" onClick={() => signInDev()}>
            Accedi in locale (sviluppo)
          </Button>
        )}
        {DEV_TEST_LOGIN && (
          <Button variant="ghost" data-track="login.dev-test" onClick={signInAsNewTestUser}>
            Nuovo utente di prova
          </Button>
        )}
        <p className={s.terms}>Continuando accetti i termini e la privacy.</p>
      </div>
    </div>
  );
}
