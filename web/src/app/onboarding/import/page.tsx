"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useScreenReady } from "@/lib/useScreenReady";

/** Old address of the history step. */
export default function Page() {
  const router = useRouter();
  useScreenReady(true);
  useEffect(() => {
    router.replace("/onboarding/storico");
  }, [router]);
  return null;
}
