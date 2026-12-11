"use client";

import type { ReactNode } from "react";
import { useMounted } from "@/lib/hydration";
import { useScreenReady } from "@/lib/useScreenReady";

/** The onboarding answers live in localStorage (they survive a reload), so a step renders
 * only after mount: the server HTML cannot know them and would mismatch. */
export function OnboardingRoute({ children, ready = true }: { children: ReactNode; ready?: boolean }) {
  const mounted = useMounted();
  useScreenReady(mounted && ready);
  return mounted ? <>{children}</> : null;
}
