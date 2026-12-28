"use client";

import { Suspense } from "react";
import { YamlImport } from "@/components/v2/piano/YamlImport";
import { useMounted } from "@/lib/hydration";
import { useScreenReady } from "@/lib/useScreenReady";

function Content() {
  // The form is restored from this device: client only.
  const mounted = useMounted();
  useScreenReady(mounted);
  return mounted ? <YamlImport /> : null;
}

/** A YAML file becomes a preview and then a draft. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
