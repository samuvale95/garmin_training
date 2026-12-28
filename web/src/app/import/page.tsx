"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useScreenReady } from "@/lib/useScreenReady";

/** Old address: everything that adds training now starts from one screen. */
export default function ImportPlanPage() {
  const router = useRouter();
  useScreenReady(true);
  useEffect(() => {
    router.replace("/week/programs/new");
  }, [router]);
  return <p className="ux-muted">Apro «Aggiungi allenamento»…</p>;
}
