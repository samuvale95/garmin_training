"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface SegmentedOption<V extends string = string> {
  value: V;
  label: ReactNode;
}

export interface SegmentedProps<V extends string = string> {
  /** Accessible name of the choice. */
  label: string;
  options: readonly SegmentedOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Prefix for each option's data-track. */
  track?: string;
  className?: string;
}

/** One-of-N switch (mock-up `.seg`) as a radiogroup: arrow keys move and select, one tab
 * stop. Selection changes instantly (a frequent action: no animation). */
export function Segmented<V extends string = string>({ label, options, value, onChange, track, className }: SegmentedProps<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, options.findIndex((o) => o.value === value));

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    let next = -1;
    if (delta) next = (index + delta + options.length) % options.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = options.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={label} className={className ? `ui-seg ${className}` : "ui-seg"}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={i === index}
          tabIndex={i === index ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={onKeyDown}
          data-track={track ? `${track}.${o.value}` : undefined}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
