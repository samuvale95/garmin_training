"use client";

import { dis } from "@/lib/disabled";
import { useState } from "react";
import Image from "next/image";
import { motion } from "framer-motion";
import { BrandMark } from "@/components/motion/BrandMark";
import { RunnerIcon, WatchIcon } from "@/components/Icons";
import { signInDev, signInWithGoogle } from "@/lib/auth";
import { useScreenReady } from "@/lib/useScreenReady";

export default function LoginPage() {
  useScreenReady(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn() {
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
    <div
      style={{
        minHeight: "100dvh",
        background: "radial-gradient(ellipse at 50% 16%, rgba(255, 215, 220, 0.38) 0%, rgba(255, 255, 255, 0) 65%), var(--bg)",
      }}
    >
      <div
        className="page"
        data-width="reading"
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          paddingTop: 24,
          paddingBottom: 32,
        }}
      >
        {/* Top Bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <BrandMark height={26} />
            <span style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-0.02em" }}>Passo</span>
          </div>
          <span className="badge">Training</span>
        </div>

        {/* Main Center Card */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 350, damping: 28 }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            textAlign: "center",
            margin: "auto 0",
            padding: "24px 0",
          }}
        >
          {/* 3D Clay Hero Presentation */}
          <div
            style={{
              position: "relative",
              width: 140,
              height: 140,
              marginBottom: 20,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                position: "absolute",
                inset: 12,
                borderRadius: "50%",
                background: "radial-gradient(circle, rgba(255, 215, 220, 0.7) 0%, rgba(255, 255, 255, 0) 70%)",
                filter: "blur(10px)",
              }}
            />
            <Image
              src="/illustrazioni/scarpe.webp"
              alt="Scarpe da corsa"
              width={130}
              height={130}
              priority
              style={{
                objectFit: "contain",
                filter: "drop-shadow(0 14px 24px rgba(28, 26, 22, 0.13))",
              }}
            />
          </div>

          <h1 className="page-title" style={{ margin: "0 0 10px" }}>
            Benvenuto su Passo
          </h1>

          <p className="page-sub" style={{ margin: "0 0 28px", maxWidth: "34ch" }}>
            Il tuo piano di allenamento intelligente, che si adatta ogni giorno al tuo stato di forma.
          </p>

          {/* Feature List */}
          <ul className="list" style={{ width: "100%", maxWidth: 360, marginBottom: 24, textAlign: "left" }}>
            <li>
              <div className="row">
                <span className="row-lead">
                  <RunnerIcon size={18} strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="row-main">
                  <span className="row-title">Adattamento reale</span>
                  <span className="row-meta">Se sei stanco o hai dolore, il piano scala</span>
                </span>
              </div>
            </li>
            <li>
              <div className="row">
                <span className="row-lead">
                  <WatchIcon size={18} strokeWidth={2} aria-hidden="true" style={{ color: "var(--info)" }} />
                </span>
                <span className="row-main">
                  <span className="row-title">Garmin & Strava</span>
                  <span className="row-meta">Sincronizzazione automatica delle attività</span>
                </span>
              </div>
            </li>
          </ul>

          {error && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="notice"
              data-tone="danger"
              role="alert"
              style={{ width: "100%", maxWidth: 360, marginBottom: 16, textAlign: "left" }}
            >
              <p>{error}</p>
            </motion.div>
          )}

          {/* High-end Google Button */}
          <motion.button data-track="login.handlesignin"
            type="button"
            onClick={handleSignIn}
            {...dis(pending, "in_caricamento")}
            whileTap={{ scale: 0.97 }}
            whileHover={{ scale: 1.015, y: -1, boxShadow: "0 8px 24px rgba(0,0,0,0.08)" }}
            transition={{ type: "spring", stiffness: 450, damping: 25 }}
            style={{
              width: "100%",
              maxWidth: 360,
              minHeight: 50,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              padding: "13px 22px",
              background: "var(--surface)",
              color: "var(--ink)",
              border: "1.5px solid var(--line-strong)",
              borderRadius: "var(--radius-pill)",
              fontSize: 15,
              fontWeight: 600,
              cursor: pending ? "default" : "pointer",
              boxShadow: "var(--shadow-1)",
              opacity: pending ? 0.75 : 1,
            }}
          >
            {pending ? (
              <span style={{ fontSize: 14, color: "var(--ink-2)" }}>Accesso in corso...</span>
            ) : (
              <>
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z" />
                  <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 10.03 0 12s.45 3.82 1.25 5.42l4.03-3.15z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z" />
                </svg>
                <span>Continua con Google</span>
              </>
            )}
          </motion.button>

          {(process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === "1" || process.env.NODE_ENV === "development") && (
            <button data-track="login.signindev"
              type="button"
              onClick={() => signInDev()}
              className="btn"
              data-variant="quiet"
              data-size="sm"
              style={{ marginTop: 12, textDecoration: "underline" }}
            >
              Accedi in locale (Modalità Sviluppo)
            </button>
          )}
        </motion.div>

        {/* Footer Info */}
        <div style={{ textAlign: "center", padding: "10px 0 0" }}>
          <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0 }}>
            Nessun abbonamento richiesto · I tuoi dati restano tuoi
          </p>
        </div>
      </div>
    </div>
  );
}
