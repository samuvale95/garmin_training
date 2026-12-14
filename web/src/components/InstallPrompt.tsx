"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { motion, AnimatePresence } from "framer-motion";
import styles from "./InstallPrompt.module.css";
import { ShareIcon, DownloadIcon, CloseIcon } from "@/components/Icons";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const emptySubscribe = () => () => {};

function readStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function readIOS(): boolean {
  const ua = window.navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) && !(window as unknown as { MSStream?: unknown }).MSStream;
}

export function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const isIOS = useSyncExternalStore(emptySubscribe, readIOS, () => false);
  const isStandalone = useSyncExternalStore(emptySubscribe, readStandalone, () => false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (isStandalone) return;

    const hasDismissed = localStorage.getItem("passo_pwa_dismissed");
    if (hasDismissed) return;

    if (isIOS) {
      const timer = setTimeout(() => setDismissed(false), 2500);
      return () => clearTimeout(timer);
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setDismissed(false);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    return () => window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
  }, [isIOS, isStandalone]);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setDismissed(true);
    }
    setDeferredPrompt(null);
  };

  const handleDismiss = () => {
    setDismissed(true);
    localStorage.setItem("passo_pwa_dismissed", "true");
  };

  if (isStandalone || dismissed) return null;

  return (
    <AnimatePresence>
      <motion.div
        className={styles.banner}
        initial={{ y: 50, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 50, opacity: 0 }}
        transition={{ type: "spring", stiffness: 400, damping: 28 }}
      >
        <div className={styles.text}>
          <p className={styles.title}>Installa Passo</p>
          <p className={styles.sub}>
            {isIOS ? (
              <>
                Tocca <ShareIcon size={12} style={{ display: "inline", verticalAlign: "-1px", margin: "0 2px" }} /> e poi <strong>&ldquo;Aggiungi alla schermata Home&rdquo;</strong>
              </>
            ) : (
              "Aprila dalla schermata Home, anche senza rete."
            )}
          </p>
        </div>

        <div className={styles.actions}>
          {!isIOS && deferredPrompt && (
            <button data-track="install-prompt.handleinstallclick" className={styles.install} onClick={handleInstallClick}>
              <DownloadIcon size={14} strokeWidth={2.2} />
              <span>Installa</span>
            </button>
          )}
          <button data-track="install-prompt.chiudi-avviso" className={styles.close} onClick={handleDismiss} aria-label="Chiudi avviso">
            <CloseIcon size={16} />
          </button>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
