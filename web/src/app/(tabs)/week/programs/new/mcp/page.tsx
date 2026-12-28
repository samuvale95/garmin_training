"use client";

import { Suspense } from "react";
import { McpConnect } from "@/components/v2/piano/McpConnect";
import { useMounted } from "@/lib/hydration";
import { useScreenReady } from "@/lib/useScreenReady";

function Content() {
  // The form is restored from this device: client only.
  const mounted = useMounted();
  useScreenReady(mounted);
  return mounted ? <McpConnect /> : null;
}

/** Connect Claude, Codex or Gemini. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
