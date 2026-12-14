"use client";

import { useIsOnline } from "@/lib/useOnline";
import { Icon } from "./Icon";

export interface OfflineBannerProps {
  /** Force visible (dev kit) instead of following the connection. */
  forceVisible?: boolean;
  /** What the user is looking at, e.g. "Ti mostro i dati di stamattina." */
  message?: string;
}

/** "Senza rete" strip (mock-up `.banner`): shown while offline, cached data stays readable. */
export function OfflineBanner({ forceVisible = false, message = "Ti mostro gli ultimi dati salvati." }: OfflineBannerProps) {
  const online = useIsOnline();
  if (online && !forceVisible) return null;
  return (
    <div className="ui-banner" role="status">
      <Icon name="wifi" size={16} />
      <span>Senza rete. {message}</span>
    </div>
  );
}
