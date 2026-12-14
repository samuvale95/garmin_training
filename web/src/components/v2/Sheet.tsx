"use client";

import { AnimatePresence, motion, useDragControls, type PanInfo } from "framer-motion";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePrefersReducedMotion, DUR, EASE_ARRAY } from "@/lib/motion";
import { Icon } from "./Icon";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Accessible name; also the visible heading unless `heading` overrides it. */
  title: string;
  /** Custom visible heading, or `false` to show none (the title stays the aria name). */
  heading?: ReactNode | false;
  /** Nearly full height (check-in, long forms). */
  full?: boolean;
  /** Sticky actions under the scrolling body. */
  footer?: ReactNode;
  /** data-track prefix for the close controls. */
  track?: string;
  children: ReactNode;
}

const noopSubscribe = () => () => {};
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 600;

/** Bottom sheet (mock-up `.sheetwrap`): modal, focus-trapped, Esc / scrim / close button /
 * swipe-down on the grab area to dismiss. Opens with --ease-drawer over 400ms; under
 * reduced motion it only fades. The rest of the page is `inert` while open. */
export function Sheet({ open, onClose, title, heading, full = false, footer, track = "sheet", children }: SheetProps) {
  const reduced = usePrefersReducedMotion();
  const drag = useDragControls();
  const panelRef = useRef<HTMLDivElement>(null);
  // Portal host: created on the client only; rendered after hydration.
  const [host] = useState<HTMLDivElement | null>(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "ui-sheet-host";
    return el;
  });
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const headingId = useId();
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  // Portal host, page inert, scroll lock, focus in / focus restore.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const siblings = Array.from(document.body.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el !== host && !el.inert);
    siblings.forEach((el) => (el.inert = true));
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    root.dataset.sheetOpen = "";
    const raf = requestAnimationFrame(() => panelRef.current?.focus());
    return () => {
      cancelAnimationFrame(raf);
      siblings.forEach((el) => (el.inert = false));
      root.style.overflow = prevOverflow;
      delete root.dataset.sheetOpen;
      previous?.focus?.();
    };
  }, [open, host]);

  useEffect(() => {
    if (!host) return;
    document.body.appendChild(host);
    return () => host.remove();
  }, [host]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeRef.current();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getAttribute("aria-hidden") !== "true");
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panelRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > DISMISS_DISTANCE || info.velocity.y > DISMISS_VELOCITY) closeRef.current();
  };

  const seconds = DUR.sheet / 1000;
  const panelMotion = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: DUR.ui / 1000, ease: EASE_ARRAY.out } }
    : { initial: { y: "100%" }, animate: { y: 0 }, exit: { y: "100%", transition: { duration: DUR.sheetExit / 1000, ease: EASE_ARRAY.drawer } }, transition: { duration: seconds, ease: EASE_ARRAY.drawer } };

  if (!host || !hydrated) return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="ui-sheet-root" onKeyDown={onKeyDown}>
          <motion.div
            className="ui-sheet-scrim"
            aria-hidden="true"
            onClick={() => closeRef.current()}
            data-track={`${track}.scrim`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: reduced ? DUR.ui / 1000 : DUR.sheetExit / 1000, ease: reduced ? EASE_ARRAY.out : EASE_ARRAY.drawer } }}
            transition={{ duration: reduced ? DUR.ui / 1000 : 0.25, ease: EASE_ARRAY.out }}
          />
          <motion.div
            ref={panelRef}
            className="ui-sheet"
            data-full={full || undefined}
            role="dialog"
            aria-modal="true"
            aria-label={heading === false ? title : undefined}
            aria-labelledby={heading === false ? undefined : headingId}
            tabIndex={-1}
            drag="y"
            dragControls={drag}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.9 }}
            dragSnapToOrigin
            onDragEnd={onDragEnd}
            {...panelMotion}
          >
            <div className="ui-sheet-grab" onPointerDown={(e) => drag.start(e)} aria-hidden="true">
              <i />
            </div>
            <button type="button" className="ui-iconbtn ui-sheet-close" data-tone="track" aria-label="Chiudi" data-track={`${track}.close`} onClick={() => closeRef.current()}>
              <Icon name="close" size={20} />
            </button>
            {heading !== false && (
              <div className="ui-sheet-head" id={headingId} onPointerDown={(e) => drag.start(e)}>
                {heading ?? <h2 className="t-disp">{title}</h2>}
              </div>
            )}
            <div className="ui-sheet-body">{children}</div>
            {footer && <div className="ui-sheet-foot">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    host,
  );
}
