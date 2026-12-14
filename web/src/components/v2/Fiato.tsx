"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { tick } from "@/lib/haptics";

/** Fiato's eight expressions (D4). Placeholder: static PNGs; the real-time 3D Fiato will
 * replace the internals later with the same props. Do not redesign. */
export type FiatoMood = "facile" | "giusta" | "dura" | "troppo" | "festa" | "neutro" | "perplesso" | "dolore";

const MOOD_LABEL: Record<FiatoMood, string> = {
  facile: "felice",
  giusta: "tranquillo",
  dura: "affaticato",
  troppo: "sfinito",
  festa: "in festa",
  neutro: "sereno",
  perplesso: "perplesso",
  dolore: "dolorante",
};

export interface FiatoProps {
  mood: FiatoMood;
  /** Square size in px. Default 200. */
  size?: number;
  /** Override the alt text. */
  label?: string;
}

/** Fiato with a soft glow behind. */
export function Fiato({ mood, size = 200, label }: FiatoProps) {
  return (
    <div className="ui-fiato" style={{ width: size, height: size }}>
      <div className="ui-fiato-glow" aria-hidden="true" />
      <Image src={`/fiato/${mood}.png`} alt={label ?? `Fiato ${MOOD_LABEL[mood]}`} width={size} height={size} unoptimized priority={false} />
    </div>
  );
}

/* ---- check-in slider: Facile · Giusta · Dura · Troppo ---- */
const EFFORT: readonly { mood: FiatoMood; label: string; token: string }[] = [
  { mood: "facile", label: "Facile", token: "--mood-facile" },
  { mood: "giusta", label: "Giusta", token: "--mood-giusta" },
  { mood: "dura", label: "Dura", token: "--mood-dura" },
  { mood: "troppo", label: "Troppo", token: "--mood-troppo" },
];

export type Effort = 0 | 1 | 2 | 3;

export interface FiatoCheckinProps {
  /** 0 Facile · 1 Giusta · 2 Dura · 3 Troppo. */
  value: Effort;
  onChange: (value: Effort) => void;
  size?: number;
  label?: string;
}

const clamp = (v: number) => Math.min(3, Math.max(0, v));

/** Check-in effort slider with Fiato cross-fading between expressions while dragging
 * (mock-up app.js `apply()`): the swap happens in the middle 16% between two detents,
 * the tint mixes continuously, each detent ticks the haptics. */
export function FiatoCheckin({ value, onChange, size = 190, label = "Fatica percepita" }: FiatoCheckinProps) {
  const [pos, setPos] = useState<number>(value);
  const [dragging, setDragging] = useState(false);
  const lastRef = useRef<number>(value);
  const inputRef = useRef<HTMLInputElement>(null);
  // While idle the thumb sits on the controlled value; while dragging it follows the finger.
  const v = dragging ? pos : value;

  const i = Math.min(2, Math.floor(v));
  const q = v - i;
  const x = Math.min(1, Math.max(0, (q - 0.42) / 0.16));
  const sq = x * x * (3 - 2 * x);
  const n = Math.round(v) as Effort;
  const mood = `color-mix(in srgb, var(${EFFORT[i].token}) ${((1 - q) * 100).toFixed(1)}%, var(${EFFORT[i + 1].token}))`;

  // The tint belongs to the whole surface Fiato sits on (mock-up: the sheet or the view),
  // so the mood colour is also written on the enclosing sheet when there is one.
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sheet = rootRef.current?.closest<HTMLElement>(".ui-sheet");
    if (!sheet) return;
    sheet.style.setProperty("--mood", mood);
  }, [mood]);

  const commit = (next: number) => {
    const r = Math.round(clamp(next)) as Effort;
    if (r !== lastRef.current) {
      lastRef.current = r;
      tick(inputRef.current);
    }
    if (r !== value) onChange(r);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const delta = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    const target = delta ? clamp(value + delta) : e.key === "Home" ? 0 : e.key === "End" ? 3 : null;
    if (target === null) return;
    e.preventDefault();
    commit(target);
  };

  return (
    <div ref={rootRef} className="ui-checkin" style={{ ["--mood" as string]: mood } as CSSProperties}>
      <div className="ui-checkin-stage">
        <div className="ui-fiato" style={{ width: size, height: size }}>
          <div className="ui-fiato-glow" aria-hidden="true" />
          {EFFORT.map((e, k) => (
            <Image
              key={e.mood}
              src={`/fiato/${e.mood}.png`}
              alt={k === n ? `Fiato ${MOOD_LABEL[e.mood]}` : ""}
              aria-hidden={k === n ? undefined : true}
              width={size}
              height={size}
              unoptimized
              loading="eager"
              data-layer=""
              style={{ opacity: k === i ? (sq < 1 ? 1 : 0) : k === i + 1 ? sq : 0 }}
            />
          ))}
        </div>
      </div>
      <div className="t-disp t-brand-text ui-checkin-label" aria-hidden="true">
        {EFFORT[n].label}
      </div>
      <input
        ref={inputRef}
        className="ui-range"
        type="range"
        min={0}
        max={3}
        step="any"
        value={v}
        aria-label={label}
        aria-valuetext={EFFORT[n].label}
        data-track="checkin.effort"
        onPointerDown={() => {
          setPos(value);
          setDragging(true);
        }}
        onChange={(e) => {
          const next = clamp(Number(e.target.value));
          setPos(next);
          commit(next);
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onBlur={() => setDragging(false)}
        onKeyDown={onKeyDown}
      />
      <div className="ui-range-labels" aria-hidden="true">
        {EFFORT.map((e) => (
          <span key={e.mood}>{e.label}</span>
        ))}
      </div>
    </div>
  );
}
