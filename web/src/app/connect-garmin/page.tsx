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
    <div className="page" data-width="reading" style={{ minHeight: "100dvh", paddingTop: 24, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <PageHeader backHref={from ? returnHref : "/"} />
          <BrandMark height={24} />
        </div>
        {profile.email && (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Avatar size={30} />
            <span style={{ fontSize: 13, color: "var(--ink-2)" }}>{profile.email}</span>
          </div>
        )}
      </div>

      <div style={{ marginTop: 24 }}>
        <WordIn active={animate} delayMs={0} className="page-title" style={{ fontSize: 34, lineHeight: 1.04 }}>
          <WatchIcon className="heading-symbol" aria-hidden="true" />Collega Garmin
        </WordIn>
        <WordIn active={animate} delayMs={100} className="page-title" style={{ fontSize: 34, lineHeight: 1.04 }}>
          Connect
        </WordIn>
      </div>

      <SlideUp active={animate} delayMs={200} className="page-sub font-serif-italic" style={{ maxWidth: 340, marginTop: 12 }}>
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
          className="card stack"
          style={{ marginTop: 20, gap: 16 }}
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
              <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0, lineHeight: 1.4 }}>
                Inserisci il codice a 6 cifre inviato da Garmin (via email, SMS o app di autenticazione).
              </p>
            </>
          ) : (
            <>
              <Field label="Email Garmin" value={email} onChange={setEmail} type="email" placeholder="luca@example.com" />
              <Field label="Password" value={password} onChange={setPassword} type="password" />
              <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
                <LockIcon aria-hidden="true" size={13} strokeWidth={2} style={{ color: "var(--ink-2)", flex: "none" }} />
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
          <div className="notice" data-tone="danger" style={{ marginTop: 16 }} role="alert">
            <p>{error}</p>
          </div>
        )}

        <div style={{ flex: 1 }} />

        <SlideUp active={animate} delayMs={500} className="stack" style={{ paddingBottom: 20, paddingTop: 20 }}>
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
                className="btn"
                data-variant="quiet"
                data-block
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
                className="btn"
                data-variant="quiet"
                data-block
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
  return <Suspense fallback={<div className="page" data-width="reading" style={{ paddingTop: 24 }}><BrandMark height={24} /></div>}><ConnectGarminContent /></Suspense>;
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
    <label className="field">
      <span>{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete={autoComplete}
        style={{ fontFamily: "var(--font-dm-mono)" }}
      />
    </label>
  );
}

function WarningCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="notice" data-tone="info">
      <div>
        <strong style={{ display: "block", marginBottom: 4 }}>{title}</strong>
        <p style={{ margin: 0 }}>{children}</p>
      </div>
    </div>
  );
}
