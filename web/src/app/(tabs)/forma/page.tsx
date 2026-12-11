"use client";

import { ScreenHeader } from "@/components/v2/ScreenHeader";
import { useScreenReady } from "@/lib/useScreenReady";

/** Placeholder (W0) so links and D7 redirects resolve; the real screen is built in Wave 1 (W1-F). */
export default function Page() {
  useScreenReady(true);
  return (
    <>
      <ScreenHeader variant="large" title="Forma" />
      <p className="ui-pad t-muted">Questa schermata arriva a breve.</p>
    </>
  );
}
