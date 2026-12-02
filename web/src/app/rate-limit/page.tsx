"use client";
import { AlertTriangleIcon as ScreenSymbol } from "@/components/Icons";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/motion/BrandMark";
import { PageHeader } from "@/components/PageHeader";
import { PrimaryButton } from "@/components/motion/primitives";
import { useConnectGarmin, useGarminStatus } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { ApiError } from "@/lib/apiClient";
import { numberToItalianWords } from "@/lib/format";
import { useScreenReady } from "@/lib/useScreenReady";

export default function RateLimitPage() {
  const router = useRouter();
  const { data } = useGarminStatus();
  useScreenReady(!!data);
  const [remaining, setRemaining] = useState<number | null>(null);
  const lastGarminEmail = usePassoStore((s) => s.lastGarminEmail);
  const latestJob = usePassoStore((s) => s.writeJobHistory[0]);
  const connect = useConnectGarmin();
  const [showPasswordField, setShowPasswordField] = useState(false);
  const [password, setPassword] = useState("");
  const [retryError, setRetryError] = useState<string | null>(null);

  // Seed/reset the local countdown when a fresh retry_after_seconds arrives, without
  // a dedicated effect+extra-render round trip -- "adjusting state during render"
  // (https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes).
  const [seededFor, setSeededFor] = useState<number | null | undefined>(undefined);
  if (data?.retry_after_seconds !== seededFor) {
    setSeededFor(data?.retry_after_seconds ?? null);
    if (data?.retry_after_seconds != null) setRemaining(data.retry_after_seconds);
  }

  useEffect(() => {
    if (remaining == null || remaining <= 0) return;
    const timer = setInterval(() => setRemaining((r) => (r != null ? Math.max(0, r - 1) : r)), 1000);
    return () => clearInterval(timer);
  }, [remaining]);

  const minutes = remaining != null ? Math.floor(remaining / 60) : 0;
  const seconds = remaining != null ? remaining % 60 : 0;
  const initialTotal = data?.retry_after_seconds || 1;
  const progress = remaining != null ? 1 - remaining / initialTotal : 0;
  const remainingSessions = latestJob ? latestJob.total - latestJob.succeeded : null;

  async function retryNow() {
    if (!lastGarminEmail || !password) return;
    setRetryError(null);
    try {
      const res = await connect.mutateAsync({ email: lastGarminEmail, password });
      if (res.mfa_required) {
        router.push("/connect-garmin");
        return;
      }
      router.push("/import");
    } catch (err) {
      setRetryError(err instanceof ApiError ? err.message : "Qualcosa non ha funzionato. Riprova.");
    }
  }

  return (
    <div style={{ minHeight: "100dvh", background: "var(--rosa-avviso)" }}>
      <div className="page stack" data-width="reading" style={{ minHeight: "100dvh", paddingTop: 24, paddingBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <PageHeader color="var(--rosso-forte)" />
            <BrandMark height={22} color="var(--rosso-forte)" forceStatic stillZone />
          </div>
          <span className="badge" data-tone="danger">fermo · non insisto</span>
        </div>

        <h1 className="page-title" style={{ color: "var(--rosso-testo)", fontSize: 28, marginTop: 8 }}>
          <ScreenSymbol className="heading-symbol" aria-hidden="true" />
          Aspetto io, così non peggiora
        </h1>

        <div className="card">
          <p className="stat-label" style={{ margin: "0 0 8px" }}>
            Riprovo tra
          </p>
          <p className="font-mono" style={{ fontSize: 50, margin: "0 0 14px", letterSpacing: "-.02em", lineHeight: 1 }}>
            {String(minutes).padStart(2, "0")}
            <span className="anim-tick">:</span>
            {String(seconds).padStart(2, "0")}
          </p>
          <div style={{ height: 6, borderRadius: 100, background: "var(--surface-sunk)", overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${Math.max(0, Math.min(100, progress * 100))}%`, background: "var(--rosso-avviso)", borderRadius: 100 }} />
          </div>
          <p className="card-text" style={{ marginTop: 14 }}>
            {data?.reason === "auth_failed"
              ? "I tentativi di accesso precedenti non sono riusciti e Passo sta aspettando prima di riprovare, così Garmin non prolunga il blocco sull’indirizzo IP."
              : "Garmin o Cloudflare hanno limitato temporaneamente i tentativi di accesso da questo server/IP (anche se le credenziali sono corrette). Ogni tentativo in più allunga il blocco: per questo non riprovo prima del tempo."}
          </p>
        </div>

        <div className="notice" data-tone="warn" style={{ alignItems: "flex-start" }}>
          <div className="stack" style={{ width: "100%", gap: 8 }}>
            <strong style={{ display: "block" }}>Cosa puoi fare adesso</strong>
            <p style={{ margin: 0 }}>
              Controlla la password sul sito di Garmin da un altro dispositivo. Se l&apos;hai cambiata, aggiornala qui: il conto alla rovescia resta, ma al primo tentativo utile entriamo.
            </p>
            {showPasswordField ? (
              <div className="stack" style={{ gap: 8 }}>
                <label className="field">
                  <span>Nuova password Garmin</span>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="nuova password"
                    style={{ fontFamily: "var(--font-dm-mono)" }}
                  />
                </label>
                {retryError && (
                  <div className="notice" data-tone="danger" role="alert">
                    <p>{retryError}</p>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <button data-track="rate-limit.setshowpasswordfield"
                  type="button"
                  onClick={() => setShowPasswordField(true)}
                  className="btn"
                  data-size="sm"
                >
                  Aggiorna la password
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="notice" data-tone="ok">
          <div>
            <strong style={{ display: "block", marginBottom: 4 }}>Il piano è al sicuro</strong>
            <p style={{ margin: 0 }}>
              {remainingSessions != null && latestJob
                ? `Le ${numberToItalianWords(latestJob.succeeded)} sessioni già scritte restano sul calendario. Riprendo dalle ${numberToItalianWords(remainingSessions)} mancanti.`
                : "Le sessioni già scritte restano sul calendario."}
            </p>
          </div>
        </div>

        <div style={{ flex: 1 }} />

        <PrimaryButton data-track="rate-limit.retrynow"
          state={remaining && remaining > 0 ? "disabled" : connect.isPending ? "loading" : "idle"}
          onClick={retryNow}
          background="var(--rosso-forte)"
          textColor="var(--crema)"
        >
          {remaining && remaining > 0 ? `Riprova tra ${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : "Riprova ora"}
        </PrimaryButton>
      </div>
    </div>
  );
}
