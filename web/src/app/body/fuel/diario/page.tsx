"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useScreenReady } from "@/lib/useScreenReady";

function LegacyFuelDiary() {
  const params = useSearchParams();
  const router = useRouter();
  useScreenReady(true);
  useEffect(() => {
    const next = new URLSearchParams(params.toString());
    if (!next.has("view")) next.set("view", "diary");
    router.replace(`/nutrition?${next.toString()}`);
  }, [params, router]);
  return <p className="ux-muted">Apro il diario…</p>;
}

export default function FuelDiaryPage() {
  return (
    <Suspense>
      <LegacyFuelDiary />
    </Suspense>
  );
}
