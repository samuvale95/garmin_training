"use client";
import { WatchIcon, SparklesIcon, UploadIcon } from "@/components/Icons";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/motion/BrandMark";
import { Illustration } from "@/components/Illustration";
import { PrimaryButton, WordIn, SlideUp } from "@/components/motion/primitives";
import { useMountOnce } from "@/lib/motion";
import { useGarminStatus, usePlanQuery } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

export default function EntryPage() {
  const router = useRouter();
  const { data: plan, isHydrated } = usePlanQuery();
  const status = useGarminStatus();
  useScreenReady(!!plan || (isHydrated && !status.isPending));
  const garminConnected = status.data?.connected ?? false;
  const animate = useMountOnce("entry");

  // A device that already has a plan, or an already-connected Garmin session (e.g.
  // opening the app on a new device/browser while the server-side session is still
  // valid), skips the welcome screen entirely -- there is no account to "log into,"
  // so there is nothing to gate a returning visit on.
  useEffect(() => {
    if (plan || garminConnected) router.replace("/today");
  }, [plan, garminConnected, router]);

  useEffect(() => {
    router.prefetch("/connect-garmin");
    router.prefetch("/week/programs/new?source=ai");
    router.prefetch("/week/programs/new?source=import");
  }, [router]);

  // Wait for both the first plan check (Postgres) and the Garmin status check before
  // showing the welcome copy -- otherwise a returning user with a saved plan and a
  // disconnected Garmin session briefly (or permanently on empty localStorage) sees it.
  const decided = isHydrated && !plan && !garminConnected && !status.isPending;
  if (!decided) {
    return (
      <div className="page" data-width="reading" style={{ minHeight: "100dvh", paddingTop: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <BrandMark height={26} />
          <span style={{ fontSize: 18, fontWeight: 600 }}>Passo</span>
        </div>
      </div>
    );
  }

  return (
    <div className="page" data-width="reading" style={{ minHeight: "100dvh", paddingTop: 24, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <BrandMark height={26} />
        <span style={{ fontSize: 18, fontWeight: 600 }}>Passo</span>
      </div>

      <div style={{ marginTop: 28 }}>
        <WordIn active={animate} delayMs={0} className="page-title" style={{ fontSize: 40, lineHeight: 1.02, letterSpacing: "-.04em" }}>
          Il tuo piano,
        </WordIn>
        <WordIn active={animate} delayMs={100} className="page-title" style={{ fontSize: 40, lineHeight: 1.06, letterSpacing: "-.04em" }}>
          da dove
        </WordIn>
        <WordIn active={animate} delayMs={200} className="page-title" style={{ fontSize: 40, lineHeight: 1.06, letterSpacing: "-.04em", color: "var(--accent)" }}>
          iniziamo?
        </WordIn>
      </div>

      <SlideUp active={animate} delayMs={300} className="page-sub font-serif-italic" style={{ fontSize: 18, maxWidth: 320, marginTop: 14 }}>
        Scegli come partire. Garmin è facoltativo: puoi collegarlo ora o quando vuoi dalle impostazioni.
      </SlideUp>

      <SlideUp active={animate} delayMs={400} style={{ position: "relative", height: 150, marginTop: 22 }}>
        <div
          className="card"
          style={{
            position: "absolute",
            inset: 0,
            background: "var(--corallo)",
            borderRadius: "var(--radius-card-lg)",
            overflow: "hidden",
            padding: "20px 22px",
          }}
        >
          <p style={{ font: "600 16px/1.3 var(--font-sans)", color: "var(--corallo-testo)", margin: 0, maxWidth: 145, position: "relative", zIndex: 2 }}>
            Un piano che segue i tuoi allenamenti.
          </p>
          <Illustration name="corsa" width={130} height={145} right={8} bottom={0} active={animate} delayMs={900} priority />
        </div>
      </SlideUp>

      <SlideUp active={animate} delayMs={500} className="stack" style={{ marginTop: 18, paddingBottom: 22 }}>
        <PrimaryButton data-track="home.connect-garmin" sheen onClick={() => router.push("/connect-garmin")}>
          <WatchIcon className="action-symbol" aria-hidden="true" />Usa il calendario Garmin
        </PrimaryButton>
        <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0, lineHeight: 1.5 }}>
          Collega Garmin per leggere calendario e attività. Un piano attivo viene inviato a Garmin Connect fino a 28 giorni; l&apos;orologio si sincronizza separatamente.
        </p>
        <button type="button" className="btn" data-block data-track="home.create-ai" onClick={() => router.push("/week/programs/new?source=ai")}><SparklesIcon className="action-symbol" aria-hidden="true" />Crea un piano con AI</button>
        <button type="button" className="btn" data-block data-track="home.import-file" onClick={() => router.push("/week/programs/new?source=import")}><UploadIcon className="action-symbol" aria-hidden="true" />Importa un file YAML/YML</button>
        <p className="field-hint" style={{ fontSize: 12, color: "var(--ink-2)", margin: 0, lineHeight: 1.5 }}>
          Puoi creare o importare una bozza senza collegare Garmin.
        </p>
      </SlideUp>
    </div>
  );
}
