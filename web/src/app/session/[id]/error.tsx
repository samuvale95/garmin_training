"use client";

import { useEffect } from "react";
import { DetailScaffold } from "@/components/DetailScaffold";
import { AppErrorState } from "@/components/v2/global-states";
import { trackUiError } from "@/lib/tracker";
import { useScreenReady } from "@/lib/useScreenReady";

export default function SessionError({ error, reset, unstable_retry }: {
  error: Error & { digest?: string };
  reset: () => void;
  unstable_retry?: () => void;
}) {
  useScreenReady(true);

  useEffect(() => {
    console.error(error);
    trackUiError(error);
  }, [error]);

  return (
    <DetailScaffold backHref="/week">
      <AppErrorState title="Seduta non disponibile" error={error} onRetry={unstable_retry ?? reset} />
    </DetailScaffold>
  );
}
