"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Icon } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { dis } from "@/lib/disabled";
import { confirm as hapticConfirm } from "@/lib/haptics";
import { useCompleteGarminMfa, useConnectGarmin } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { OnboardingFrame } from "./OnboardingFrame";
import s from "./onboarding.module.css";

/** The watch brands of the mock-up: only Garmin is supported today. */
const BRANDS: readonly { name: string; sub: string; on: boolean }[] = [
  { name: "Garmin", sub: "Connect", on: true },
  { name: "Coros", sub: "presto", on: false },
  { name: "Polar", sub: "presto", on: false },
  { name: "Suunto", sub: "presto", on: false },
  { name: "Apple", sub: "presto", on: false },
  { name: "Wahoo", sub: "presto", on: false },
];

const OTP_LENGTH = 6;

export interface WatchConnectProps {
  /** "Passo 3 di 5" in the first run; nothing when reached from the profile. */
  sub?: string;
  back?: string;
  /** Called once the account is connected (with or without the 2FA code). */
  onConnected: () => void;
  /** Extra actions under "Collega" (e.g. "Continua senza orologio"). */
  secondary?: ReactNode;
  track: string;
  /** Dev fixtures: open on the code screen. */
  initialMfa?: boolean;
}

/** Mock-up `garmin` + `garmin_2fa`: brand chooser, Garmin account credentials, then the
 * six-digit code when the account has two-step verification (POST /garmin/connect, then
 * /garmin/connect/mfa). Copy says "orologio"; "Garmin" only names the account. */
export function WatchConnect({ sub, back, onConnected, secondary, track, initialMfa = false }: WatchConnectProps) {
  const router = useRouter();
  const connect = useConnectGarmin();
  const completeMfa = useCompleteGarminMfa();
  const setLastGarminEmail = usePassoStore((st) => st.setLastGarminEmail);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfa, setMfa] = useState(initialMfa);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  const fail = (err: unknown, fallback: string) => {
    if (err instanceof ApiError && err.category === "rate_limited") {
      router.push("/rate-limit");
      return;
    }
    setError(err instanceof ApiError ? err.message : fallback);
  };

  async function submitCredentials(isResend = false) {
    setError(null);
    if (!email.trim() || !password) {
      setError("Scrivi email e password dell'account Garmin.");
      return;
    }
    setLastGarminEmail(email.trim());
    try {
      const res = await connect.mutateAsync({ email: email.trim(), password });
      if (res.mfa_required) {
        setCode("");
        setMfa(true);
        setResent(isResend);
        requestAnimationFrame(() => codeRef.current?.focus());
        return;
      }
      hapticConfirm();
      onConnected();
    } catch (err) {
      fail(err, "Non riesco a collegare l'orologio. Riprova.");
    }
  }

  async function submitCode() {
    if (code.length < OTP_LENGTH) {
      setError("Servono tutte e sei le cifre.");
      return;
    }
    setError(null);
    try {
      await completeMfa.mutateAsync({ mfa_code: code });
      hapticConfirm();
      onConnected();
    } catch (err) {
      fail(err, "Codice non valido o scaduto. Riprova.");
    }
  }

  const errorLine = error && (
    <p className={s.formError} role="alert">
      <Icon name="alert" size={16} />
      {error}
    </p>
  );

  if (mfa) {
    return (
      <OnboardingFrame
        track={`${track}.2fa`}
        sub={sub}
        onBack={() => {
          setMfa(false);
          setError(null);
        }}
        title="Codice di verifica"
        lead={email ? `Garmin ti ha mandato un codice di sei cifre per ${maskEmail(email)}.` : "Garmin ti ha mandato un codice di sei cifre."}
        foot={
          <>
            {errorLine}
            <Button data-track={`${track}.2fa.verify`} busy={completeMfa.isPending} busyLabel="Verifico…" onClick={submitCode}>
              Verifica
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitCode();
          }}
        >
          <div className={s.otp}>
            {Array.from({ length: OTP_LENGTH }, (_, i) => (
              <span key={i} className={s.otpBox} data-cur={i === Math.min(code.length, OTP_LENGTH - 1) || undefined} aria-hidden="true">
                {code[i] ?? ""}
              </span>
            ))}
            <input
              ref={codeRef}
              className={s.otpInput}
              aria-label="Codice di verifica, sei cifre"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={OTP_LENGTH}
              value={code}
              onChange={(e) => {
                const next = e.target.value.replace(/\D/g, "").slice(0, OTP_LENGTH);
                setCode(next);
                setError(null);
              }}
              data-track={`${track}.2fa.code`}
            />
          </div>
        </form>
        <button
          type="button"
          className={s.link}
          data-track={`${track}.2fa.resend`}
          {...dis(connect.isPending, "in_caricamento")}
          onClick={() => {
            if (!connect.isPending) void submitCredentials(true);
          }}
        >
          {connect.isPending ? "Rimando…" : resent ? "Codice rimandato. Ancora niente? Rimanda" : "Non è arrivato? Rimanda"}
        </button>
      </OnboardingFrame>
    );
  }

  return (
    <OnboardingFrame
      track={track}
      sub={sub}
      back={back}
      title="Collega l'orologio"
      lead="Leggo corse, sonno e HRV. Scrivo le sedute sull'orologio."
      footAtBottom
      foot={
        <>
          {errorLine}
          <Button data-track={`${track}.connect`} busy={connect.isPending} busyLabel="Collego…" onClick={() => submitCredentials()}>
            Collega
          </Button>
          {secondary}
        </>
      }
    >
      <div className={s.brands} role="group" aria-label="Marca dell'orologio">
        {BRANDS.map((b) => (
          <button
            key={b.name}
            type="button"
            className={s.brand}
            aria-pressed={b.on}
            {...dis(!b.on, "presto")}
            aria-label={b.on ? `${b.name} ${b.sub}` : `${b.name}, presto`}
            data-track={`${track}.brand.${b.name.toLowerCase()}`}
          >
            {b.name}
            <small>{b.sub}</small>
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitCredentials();
        }}
      >
        <Field label="Email dell'account Garmin" type="email" autoComplete="username" inputMode="email" placeholder="nome@esempio.it" value={email} onChange={(e) => setEmail(e.target.value)} enterKeyHint="next" />
        <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} enterKeyHint="go" />
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
      <p className={s.note}>
        <Icon name="lock" size={16} />
        <span>Non salvo la password: tengo solo un accesso cifrato all&apos;orologio.</span>
      </p>
    </OnboardingFrame>
  );
}

/** "samuele@gmail.com" → "sam…@gmail.com" (as in the mock-up). */
function maskEmail(email: string): string {
  const [user, domain] = email.trim().split("@");
  if (!domain) return email.trim();
  return `${user.slice(0, 3)}…@${domain}`;
}
