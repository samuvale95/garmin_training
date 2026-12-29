"use client";

import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { tick } from "@/lib/haptics";
import { NutrientMark } from "./Marks";
import { NUTRIENT, parse, type Nutrient } from "./model";
import s from "./cibo.module.css";

interface Drag {
  x: number;
  y: number;
  base: number;
  last: number;
  on: boolean;
}

/** Il numero di un nutriente: si corregge trascinandolo in orizzontale (dito o mouse),
 * scrivendoci dentro, o con le frecce. Il gesto verticale resta allo scorrimento. */
export function NumberDrag({ nutrient, value, progress, active, onActive, onChange }: { nutrient: Nutrient; value: string; progress: number; active: boolean; onActive: (on: boolean) => void; onChange: (value: string) => void }) {
  const meta = NUTRIENT[nutrient];
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  const number = parse(value);
  // Mentre la stima arriva il numero sale; chi sta scrivendo vede sempre il proprio testo.
  const shown = focused || progress >= 1 || number == null ? value : String(Math.round(number * progress));
  const clamp = (v: number) => Math.min(meta.max, Math.max(0, v));

  const end = () => {
    drag.current = null;
    setDragging(false);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    const base = Math.round(number ?? 0);
    drag.current = { x: e.clientX, y: e.clientY, base, last: base, on: false };
    // Col mouse niente selezione di testo: il clic senza trascinamento dà il fuoco in pointerup.
    if (e.pointerType === "mouse" && document.activeElement !== input.current) e.preventDefault();
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (e.pointerType === "mouse" && e.buttons === 0) return end();
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) return end();
      if (Math.abs(dx) <= 6 || Math.abs(dx) <= Math.abs(dy)) return;
      d.on = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      input.current?.blur();
      setDragging(true);
    }
    const next = clamp(d.base + Math.trunc(dx / meta.pxPerStep) * meta.step);
    if (next !== d.last) {
      d.last = next;
      tick(null);
      onChange(String(next));
    }
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && drag.current && !drag.current.on) {
      input.current?.focus();
      input.current?.select();
    }
    end();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const by = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : e.key === "PageUp" ? 10 : e.key === "PageDown" ? -10 : 0;
    if (!by) return;
    e.preventDefault();
    onChange(String(clamp(Math.round(number ?? 0) + by * meta.step)));
  };

  return (
    <div
      className={s.tile}
      data-nu={nutrient}
      data-active={active || dragging || undefined}
      data-dragging={dragging || undefined}
      onPointerEnter={(e) => e.pointerType === "mouse" && onActive(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && onActive(false)}
    >
      <label className={s.tileLabel} htmlFor={id}>
        <NutrientMark nutrient={nutrient} />
        {meta.short}
      </label>
      <div className={s.dragRow} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={end}>
        <span className={s.arrow} aria-hidden="true">
          ‹
        </span>
        <input
          ref={input}
          id={id}
          className={`t-num ${s.number}`}
          type="text"
          role="spinbutton"
          inputMode="decimal"
          autoComplete="off"
          value={shown}
          placeholder="—"
          aria-label={`${meta.name}, ${meta.spoken}`}
          aria-valuenow={number == null ? undefined : Math.round(number)}
          aria-valuemin={0}
          aria-valuemax={meta.max}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => {
            setFocused(true);
            onActive(true);
          }}
          onBlur={() => {
            setFocused(false);
            onActive(false);
          }}
          data-track="pasto.correct"
        />
        <span className={s.arrow} aria-hidden="true">
          ›
        </span>
      </div>
      <div className={s.unit} aria-hidden="true">
        {meta.unit}
      </div>
    </div>
  );
}
