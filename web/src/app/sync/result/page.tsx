"use client";

import { Suspense } from "react";
import { ResultScreen } from "@/components/v2/sync/ResultScreen";

export default function SyncResultPage() {
  return (
    <Suspense fallback={null}>
      <ResultScreen />
    </Suspense>
  );
}
