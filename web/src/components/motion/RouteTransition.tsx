"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useMotionEnabled } from "@/lib/motion";

// Screens 04, 05, 14 -- the "still zone" (MOTION.md §1.4/§3.2): navigating into them is
// a pure cross-fade, never a directional push.
const STILL_ZONE_PATHS = ["/diff", "/confirm-deletions", "/rate-limit"];

const TAB_GROUP_PATHS = ["/today", "/week", "/week/programs", "/week/goals", "/forma", "/forma/corse"];

/** Shared key for the three tabs -- see `routeKey`. */
const TAB_GROUP_KEY = "__tabs__";

export function isStillZoneRoute(pathname: string): boolean {
  return STILL_ZONE_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** True for the three tab routes themselves, not for pages nested under them. */
export function isTabRoute(pathname: string): boolean {
  return TAB_GROUP_PATHS.includes(pathname);
}

/**
 * The three tabs collapse to one key so the root transition doesn't fire when you
 * switch tabs -- otherwise the whole (tabs) layout, TabBar included, would be torn down
 * and remounted on every tab tap. Tab switches are instant (D6).
 */
function routeKey(pathname: string): string {
  return isTabRoute(pathname) ? TAB_GROUP_KEY : pathname;
}

/** Keep the layout mounted across navigation. A short fade avoids translating
 * fixed controls and leaves the incoming screen readable even on slow devices. */
export function RouteTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { reduced } = useMotionEnabled();
  const key = routeKey(pathname);
  const previous = useRef(key);
  const container = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const changed = previous.current !== key;
    previous.current = key;
    if (!changed || reduced) return;
    const animation = container.current?.animate(
      [{ opacity: 0.76 }, { opacity: 1 }],
      { duration: 150, easing: "ease-out" },
    );
    return () => animation?.cancel();
  }, [key, reduced]);

  return (
    <div
      ref={container}
      data-still={isStillZoneRoute(pathname) || undefined}
      style={{ width: "100%", minHeight: "100%", display: "flex", flexDirection: "column", flex: 1 }}
    >
      {children}
    </div>
  );
}
