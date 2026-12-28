"use client";

import { useEffect } from "react";
import { Button } from "@/components/v2";
import { AppErrorState } from "@/components/v2/global-states";
import { trackUiError } from "@/lib/tracker";
import { useScreenReady } from "@/lib/useScreenReady";

/** Route error boundary (mock-up `errore`, generic): what happened, that the data is
 * safe, retry or go back to Oggi. `unstable_retry` re-fetches and re-renders the segment
 * (Next 16); `reset` is the fallback on versions without it. */
export default function RouteError({ error, reset, unstable_retry }: { error: Error & { digest?: string }; reset: () => void; unstable_retry?: () => void }) {
  useScreenReady(true);
  useEffect(() => {
    console.error(error);
    trackUiError(error);
  }, [error]);

  return (
    <div style={{ minHeight: "70dvh", display: "flex", flexDirection: "column" }}>
      <AppErrorState
        title="Questa schermata non si è aperta"
        error={error}
        onRetry={() => (unstable_retry ?? reset)()}
        secondary={
          <Button variant="ghost" href="/today" data-track="error.today">
            Vai a Oggi
          </Button>
        }
      />
    </div>
  );
}
