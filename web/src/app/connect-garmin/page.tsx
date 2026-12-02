"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Avatar } from "@/components/Avatar";
import { BrandMark } from "@/components/motion/BrandMark";
import { PageHeader } from "@/components/PageHeader";
import { PrimaryButton, WordIn, SlideUp } from "@/components/motion/primitives";
import { LockIcon, WatchIcon } from "@/components/Icons";
import { useMountOnce } from "@/lib/motion";
import { useConnectGarmin, useCompleteGarminMfa } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { ApiError } from "@/lib/apiClient";
import { useScreenReady } from "@/lib/useScreenReady";
import { safeReturnHref } from "@/lib/navigation";

function ConnectGarminContent() {
  useScreenReady(true);
  const router = useRouter();
  const params = useSearchParams();
  const from = params.get("from");
  const returnHref = safeReturnHref(from, "/today");
  const animate = useMountOnce("connect-garmin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaStep, setMfaStep] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const connect = useConnectGarmin();
  const completeMfa = useCompleteGarminMfa();
  const profile = usePassoStore((s) => s.profile);

  const setLastGarminEmail = usePassoStore((s) => s.setLastGarminEmail);

  async function handleConnect() {
    setError(null);
    setLastGarminEmail(email);
    try {
      const res = await connect.mutateAsync({ email, password });
      if (res.mfa_required) {
        setMfaCode("");
        setMfaStep(true);
        return;
      }
      router.push(returnHref);
    } catch (err) {
      if (err instanceof ApiError && err.category === "rate_limited") {
        router.push("/rate-limit");
        return;
      }
      setError(err instanceof ApiError ? err.message : "Qualcosa non ha funzionato. Riprova.");
    }
  }

  async function handleVerifyMfa() {
    if (!mfaCode.trim()) return;
    setError(null);
    try {
      await completeMfa.mutateAsync({ mfa_code: mfaCode.trim() });
      router.push(returnHref);
    } catch (err) {
      if (err instanceof ApiError && err.category === "rate_limited") {
        router.push("/rate-limit");
        return;
      }
      setError(err instanceof ApiError ? err.message : "Codice non valido o scaduto. Riprova.");
    }
  }

  function handleBackToCredentials() {
    setMfaStep(false);
    setMfaCode("");
    setError(null);
  }

  return (
    <div style={{ padding: "30px 22px 0", display: "flex", flexDirection: "column", minHeight: "100dvh" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <PageHeader backHref={from ? returnHref : "/"} />
          <BrandMark height={24} />
        </div>
        {profile.email && (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Avatar size={30} />
            <span style={{ fontSize: 13, color: "var(--inchiostro-70)" }}>{profile.email}</span>
          </div>
        )}
      </div>

      <div style={{ marginTop: 24 }}>
        <WordIn active={animate} delayMs={0} style={{ font: "600 34px/1.04 var(--font-sans)", letterSpacing: "-.035em" }}>
          <WatchIcon className="heading-symbol" aria-hidden="true" />Collega Garmin
        </WordIn>
        <WordIn active={animate} delayMs={100} style={{ font: "600 34px/1.04 var(--font-sans)", letterSpacing: "-.035em" }}>
          Connect
        </WordIn>
      </div>

      <SlideUp active={animate} delayMs={200} className="font-serif-italic" style={{ fontSize: 17, color: "var(--inchiostro-70)", maxWidth: 290, marginTop: 12 }}>
        Leggi calendario e attività Garmin. Se attivi un piano, le sedute vengono inviate a Garmin Connect fino a 28 giorni; l&apos;orologio si sincronizza separatamente.
      </SlideUp>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (mfaStep) void handleVerifyMfa();
          else void handleConnect();
        }}
        style={{ display: "flex", flexDirection: "column", flex: 1 }}
      >
        <SlideUp
          active={animate}
          delayMs={300}
          style={{ background: "var(--crema-card)", borderRadius: "var(--radius-card-lg)", padding: 20, marginTop: 20, display: "flex", flexDirection: "column", gap: 16 }}
        >
          {mfaStep ? (
            <>
              <Field
                label="Codice di verifica"
                value={mfaCode}
                onChange={setMfaCode}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
              />
              <p style={{ fontSize: 12, color: "var(--inchiostro-50)", margin: 0, lineHeight: 1.4 }}>
                Inserisci il codice a 6 cifre inviato da Garmin (via email, SMS o app di autenticazione).
              </p>
            </>
          ) : (
            <>
              <Field label="Email Garmin" value={email} onChange={setEmail} type="email" placeholder="luca@example.com" />
              <Field label="Password" value={password} onChange={setPassword} type="password" />
              <p style={{ fontSize: 12, color: "var(--inchiostro-50)", margin: 0, display: "flex", alignItems: "center", gap: 5 }}>
                <LockIcon aria-hidden="true" size={13} strokeWidth={2} style={{ color: "var(--inchiostro-50)" }} />
                <span>Invio le credenziali al server per accedere a Garmin. Non salvo la password; conservo i token cifrati.</span>
              </p>
            </>
          )}
        </SlideUp>

        {!mfaStep && (
          <SlideUp active={animate} delayMs={400} style={{ marginTop: 16 }}>
            <WarningCard title="Verifica in due passaggi">
              Se il tuo account ha la verifica in due passaggi attiva, dopo aver premuto Collega ti chiederemo il codice inviato da Garmin.
            </WarningCard>
          </SlideUp>
        )}

        {error && (
          <p style={{ color: "var(--rosso-forte)", fontSize: 13, marginTop: 16 }} role="alert">
            {error}
          </p>
        )}

        <div style={{ flex: 1 }} />

        <SlideUp active={animate} delayMs={500} style={{ paddingBottom: 20, display: "flex", flexDirection: "column", gap: 12 }}>
          {mfaStep ? (
            <>
              <PrimaryButton data-track="connect-garmin.verify-mfa"
                type="submit"
                state={completeMfa.isPending ? "loading" : !mfaCode.trim() ? "disabled" : "idle"}
              >
                Verifica codice
              </PrimaryButton>
              <button data-track="connect-garmin.back-to-credentials"
                type="button"
                onClick={handleBackToCredentials}
                className="tap-target"
                style={{ background: "none", border: "none", color: "var(--inchiostro-50)", fontSize: 13, cursor: "pointer" }}
              >
                Torna indietro
              </button>
            </>
          ) : (
            <>
              <PrimaryButton data-track="connect-garmin.handleconnect"
                type="submit"
                state={connect.isPending ? "loading" : "idle"}
              >
                Collega
              </PrimaryButton>
              <button data-track="connect-garmin.router-push"
                type="button"
                onClick={() => router.push(returnHref)}
                className="tap-target"
                style={{ background: "none", border: "none", color: "var(--inchiostro-50)", fontSize: 13, cursor: "pointer" }}
              >
                Continua senza Garmin
              </button>
            </>
          )}
        </SlideUp>
      </form>
    </div>
  );
}

export default function ConnectGarminPage() {
  return <Suspense fallback={<div style={{ padding: "30px 22px" }}><BrandMark height={24} /></div>}><ConnectGarminContent /></Suspense>;
}

function Field({
  label,
  value,
  onChange,
  type,
  placeholder,
  inputMode,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type: string;
  placeholder?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  autoComplete?: string;
}) {
  return (
    <label style={{ display: "block" }}>
      <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--inchiostro-70)", marginBottom: 8 }}>
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete={autoComplete}
        style={{
          width: "100%",
          border: "none",
          borderBottom: `1.5px solid ${value ? "var(--inchiostro)" : "var(--sabbia-bordo)"}`,
          background: "transparent",
          fontFamily: "var(--font-dm-mono)",
          fontSize: 16,
          padding: "4px 0 9px",
        }}
      />
    </label>
  );
}

function WarningCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ flex: 1, background: "var(--sabbia)", borderRadius: "var(--radius-chip)", padding: 12 }}>
      <p style={{ fontSize: 12, fontWeight: 600, margin: "0 0 4px" }}>{title}</p>
      <p style={{ fontSize: 12, color: "var(--inchiostro-50)", margin: 0, lineHeight: 1.4 }}>{children}</p>
    </div>
  );
}
