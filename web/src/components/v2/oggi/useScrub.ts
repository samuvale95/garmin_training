"use client";

import { useRef, type MouseEvent, type PointerEvent } from "react";

/** Un tocco fermo più lungo di così diventa lettura, non più un tocco. */
const HOLD_MS = 300;
const SLOP = 6;

interface Gesture {
  id: number;
  x: number;
  y: number;
  touch: boolean;
  engaged: boolean;
  /** Il dito sta scorrendo la pagina: questo gesto non ci riguarda più. */
  dead: boolean;
  timer: number;
}

/** Lettura sotto il cursore o sotto il dito, con lo stesso codice.
 *
 * Mouse: basta passare sopra; il clic resta un clic. Dito: la lettura parte solo se il
 * movimento è orizzontale (o dopo un tocco fermo), così lo scorrimento verticale resta
 * alla pagina (`touch-action: pan-y` sull'elemento). Al rilascio si torna ai totali e il
 * clic che segue un trascinamento viene annullato. */
export function useScrub(read: (fraction: number) => void, clear: () => void) {
  const gesture = useRef<Gesture | null>(null);
  const swallow = useRef(false);

  const fraction = (el: Element, clientX: number) => {
    const r = el.getBoundingClientRect();
    return Math.min(0.9999, Math.max(0, (clientX - r.left) / (r.width || 1)));
  };

  const engage = (el: Element, g: Gesture) => {
    g.engaged = true;
    swallow.current = true;
    window.clearTimeout(g.timer);
    try {
      el.setPointerCapture(g.id);
    } catch {
      /* il puntatore è già stato rilasciato */
    }
  };

  const drop = () => {
    if (gesture.current) window.clearTimeout(gesture.current.timer);
    gesture.current = null;
  };

  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      drop();
      swallow.current = false;
      const el = e.currentTarget;
      const x = e.clientX;
      const g: Gesture = { id: e.pointerId, x, y: e.clientY, touch: e.pointerType !== "mouse", engaged: false, dead: false, timer: 0 };
      gesture.current = g;
      if (g.touch) {
        g.timer = window.setTimeout(() => {
          if (gesture.current !== g || g.dead) return;
          engage(el, g);
          read(fraction(el, x));
        }, HOLD_MS);
      } else read(fraction(el, x));
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const g = gesture.current;
      if (!g) {
        if (e.pointerType === "mouse") read(fraction(e.currentTarget, e.clientX));
        return;
      }
      if (g.id !== e.pointerId || g.dead) return;
      const dx = Math.abs(e.clientX - g.x);
      const dy = Math.abs(e.clientY - g.y);
      if (!g.engaged) {
        if (dx > SLOP && dx > dy) engage(e.currentTarget, g);
        else if (g.touch) {
          if (dy > SLOP) {
            g.dead = true;
            window.clearTimeout(g.timer);
          }
          return;
        }
      }
      read(fraction(e.currentTarget, e.clientX));
    },
    onPointerUp: () => {
      const touch = gesture.current?.touch;
      drop();
      if (touch) clear();
    },
    onPointerCancel: () => {
      drop();
      clear();
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && !gesture.current) clear();
    },
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (!swallow.current) return;
      swallow.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (gesture.current?.touch) e.preventDefault();
    },
  };
}
