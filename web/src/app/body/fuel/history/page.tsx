"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useScreenReady } from "@/lib/useScreenReady";

function LegacyFuelHistory() {
  const params = useSearchParams();
  const router = useRouter();
  useScreenReady(true);
  useEffect(() => {
    const next = new URLSearchParams(params.toString());
    if (!next.has("view")) next.set("view", "week");
    router.replace(`/nutrition?${next.toString()}`);
  }, [params, router]);
  return <p className="ux-muted">Apro la settimana nutrizione…</p>;
}

export default function FuelHistoryPage() {
  return (
    <Suspense>
      <LegacyFuelHistory />
    </Suspense>
  );
}
