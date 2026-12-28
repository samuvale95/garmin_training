"use client";

import { usePathname } from "next/navigation";
import { ScreenSkeleton } from "@/components/v2/global-states";

/** Shown while a tab's route code is still arriving (mock-up `caricamento`). */
export default function Loading() {
  const pathname = usePathname();
  const variant = pathname.startsWith("/week") ? "week" : pathname.startsWith("/forma") ? "forma" : "today";
  return <ScreenSkeleton variant={variant} />;
}
