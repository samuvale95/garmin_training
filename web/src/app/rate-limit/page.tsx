"use client";

import { useEffect, useState } from "react";
import { RateLimitView } from "@/components/v2/piano/WatchScreens";
import { useGarminStatus } from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { useScreenReady } from "@/lib/useScreenReady";

function retryLabel(seconds: number | null): string | null {
  if (seconds == null || seconds <= 0) return null;
  const m = Math.ceil(seconds / 60);
  if (m < 60) return `tra ${m} ${m === 1 ? "minuto" : "minuti"}`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return `tra ${h} h${r ? ` ${r}′` : ""}`;
}

/** `rate_limit`: the watch service limited the logins; the plan is safe. */
export default function RateLimitPage() {
  const { data, isError } = useGarminStatus();
  const latestJob = usePassoStore((s) => s.writeJobHistory[0]);
  useScreenReady(!!data || isError);
  // Counted down locally between status polls.
  const [left, setLeft] = useState<number | null>(null);
  const [seeded, setSeeded] = useState<number | undefined>(undefined);
  if (data && data.retry_after_seconds !== seeded) {
    setSeeded(data.retry_after_seconds);
    setLeft(data.retry_after_seconds);
  }
  useEffect(() => {
    if (left == null || left <= 0) return;
    const t = window.setInterval(() => setLeft((x) => (x != null ? Math.max(0, x - 30) : x)), 30_000);
    return () => window.clearInterval(t);
  }, [left]);

  return <RateLimitView retryIn={retryLabel(left)} written={latestJob ? latestJob.succeeded : null} authFailed={data?.reason === "auth_failed"} />;
}
