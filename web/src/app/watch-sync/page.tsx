"use client";
import { WatchIcon as ScreenSymbol } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Illustration } from "@/components/Illustration";
import { PrimaryButton, SlideUp, WordIn } from "@/components/motion/primitives";
import { useMotionEnabled, useMountOnce } from "@/lib/motion";
import { useRefreshServerData } from "@/lib/queries";
import { lastSyncLabel, missingDataNote, useWatchSyncStatus } from "@/lib/watchSync";
import { useScreenReady } from "@/lib/useScreenReady";

/** Garmin Connect Mobile's URL scheme. The watch -> cloud sync is the Garmin app's job
 * and only its job: there is no API to trigger it from here, so the whole screen exists
 * to hand the user over to it (spec, "Comportamento"). */
const GARMIN_CONNECT_SCHEME = "gcm-ciq://";
const STORE_IOS = "https://apps.apple.com/app/garmin-connect/id583446403";
const STORE_ANDROID = "https://play.google.com/store/apps/details?id=com.garmin.android.apps.connectmobile";

/** Opens the app, or the store if it isn't installed.
 *
 * A custom scheme gives no "it failed" event, so the fallback is a timer that only gets
 * to run if the page was never backgrounded -- being backgrounded *is* the success
 * signal. The elapsed-time check covers the other direction: a throttled timer that
 * finally fires on the way back from Garmin Connect must not bounce the user to a store
 * page for an app they clearly have. */
function openGarminConnect(): void {
  const store = /iPad|iPhone|iPod/.test(navigator.userAgent) ? STORE_IOS : STORE_ANDROID;
  const startedAt = Date.now();
  let timer = 0;

  const stopFallback = () => {
    if (document.visibilityState !== "hidden") return;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", stopFallback);
  };

  timer = window.setTimeout(() => {
    document.removeEventListener("visibilitychange", stopFallback);
    if (document.visibilityState === "visible" && Date.now() - startedAt < 2000) {
      window.location.href = store;
    }
  }, 1200);

  document.addEventListener("visibilitychange", stopFallback);
  window.location.href = GARMIN_CONNECT_SCHEME;
}

/**
 * Screen 19 -- "L'orologio non ha ancora parlato".
 *
 * Stands in for Oggi and Come stai while the watch hasn't pushed to Garmin's cloud (see
 * useWatchSyncStatus). Deliberately cold -- azzurro + blu notte, no corallo anywhere --
 * so a glance tells it apart from the coral Home. It is seen often, and in the morning:
 * one title, one instruction, what's missing, and the way out.
 */
export default function WatchSyncPage() {
  const router = useRouter();
  const animate = useMountOnce("watch-sync");
  const { reduced } = useMotionEnabled();
  const watch = useWatchSyncStatus();
  useScreenReady(watch.ready);
  const { mutate: recheck, isPending: rechecking } = useRefreshServerData();

  // The data arrived (here, or while the user was over in Garmin Connect): this screen
  // has nothing left to say, so it gets out of the way on its own.
  useEffect(() => {
    if (watch.ready && !watch.blocking) router.replace("/today");
  }, [watch.ready, watch.blocking, router]);

  // Coming back to the app is the whole point of the CTA, so re-ask on the way back
  // rather than making the user press "ricontrolla" for the thing they just did.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") recheck();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [recheck]);

  const note = missingDataNote(watch.missing);

  return (
    <div className="detail stack" style={{ minHeight: "100dvh", paddingTop: 18, paddingBottom: 24 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span
          aria-hidden="true"
          className={reduced ? undefined : "anim-dot-pulse"}
          style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--azzurro-tratto)", flex: "none" }}
        />
        <span
          style={{ font: "600 12px var(--font-sans)", color: "var(--ink-2)" }}
          aria-live="polite"
        >
          {rechecking ? "controllo in corso" : "in attesa dell'orologio"}
        </span>
      </div>

      {/* Two forced lines, not a wrapped paragraph: the break is part of the setting. */}
      <h1 className="page-title" style={{ margin: 0, fontSize: 32, lineHeight: 1.06 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />
        <WordIn active={animate}>
          L&apos;orologio non
        </WordIn>
        <WordIn active={animate} delayMs={80}>
          ha ancora parlato
        </WordIn>
      </h1>

      <SlideUp
        active={animate}
        delayMs={100}
        as="p"
        className="page-sub font-serif-italic"
        style={{ maxWidth: "36ch", margin: 0 }}
      >
        Apri Garmin Connect con l&apos;orologio al polso: venti secondi e torno a dirti come stai.
      </SlideUp>

      <SlideUp
        active={animate}
        delayMs={180}
        className="card"
        style={{
          background: "var(--azzurro)",
          color: "var(--azzurro-testo)",
          borderRadius: "var(--radius-card-lg)",
          padding: 20,
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          overflow: "hidden",
        }}
      >
        <div style={{ flex: "1 1 180px", minWidth: 0 }}>
          <p style={{ font: "600 12px var(--font-sans)", color: "var(--azzurro-testo)", margin: 0 }}>
            ultimo sync
          </p>
          <p style={{ font: "600 22px/1.1 var(--font-sans)", letterSpacing: "-.02em", margin: "4px 0 0" }}>
            {watch.ready ? lastSyncLabel(watch.lastSyncedAt) : "—"}
          </p>
          {note && (
            <p style={{ font: "500 13px/1.5 var(--font-sans)", color: "var(--azzurro-testo)", margin: "10px 0 0" }}>{note}</p>
          )}
        </div>
        <div style={{ flex: "0 0 auto", marginLeft: "auto" }}>
          <Illustration name="sync" width={168} height={168} position="relative" active={animate} delayMs={600} />
        </div>
      </SlideUp>

      <div style={{ flex: 1 }} />

      <div className="stack" style={{ paddingTop: 8 }}>
        <SlideUp active={animate} delayMs={400}>
          <PrimaryButton data-track="watch-sync.opengarminconnect"
            onClick={openGarminConnect}
            background="color-mix(in srgb, var(--azzurro-testo) 72%, var(--azzurro))"
            fillColor="var(--azzurro-testo)"
            textColor="var(--azzurro-su-scuro)"
          >
            Apri Garmin Connect
          </PrimaryButton>
        </SlideUp>
        {/* No toast when the answer is still "nothing": the screen simply stays, and the
            "ultimo sync" value updates only if it actually changed. */}
        <button data-track="watch-sync.recheck"
          type="button"
          onClick={() => recheck()}
          {...dis(rechecking, "in_caricamento")}
          className="btn"
          data-variant="quiet"
          data-block
        >
          Ho già sincronizzato, ricontrolla
        </button>
      </div>
    </div>
  );
}
