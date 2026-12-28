"use client";

import { Suspense } from "react";
import { AiRequest } from "@/components/v2/piano/AiRequest";
import { useMounted } from "@/lib/hydration";
import { useScreenReady } from "@/lib/useScreenReady";

function Content() {
  // The form is restored from this device: client only.
  const mounted = useMounted();
  useScreenReady(mounted);
  return mounted ? <AiRequest /> : null;
}

/** Free-text request to the AI, for one session or a program. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
