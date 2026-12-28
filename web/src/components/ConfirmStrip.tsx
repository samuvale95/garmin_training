"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * An inline "are you sure?" strip. Opened from the keyboard, the choice has to be where
 * the focus is: on the safe button (the one carrying `data-safe`). Esc takes the safe
 * way out, and the focus goes back to whatever opened the strip.
 */
export function ConfirmStrip({
  label,
  onCancel,
  busy = false,
  children,
}: {
  label: string;
  onCancel: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    strip.current?.querySelector<HTMLElement>("[data-safe]")?.focus();
    return () => opener?.focus();
  }, []);
  return (
    <div
      ref={strip}
      className="confirm-strip"
      role="alertdialog"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      {children}
    </div>
  );
}
