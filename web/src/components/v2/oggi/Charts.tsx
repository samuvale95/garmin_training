"use client";

import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { tick } from "@/lib/haptics";
import type { SessionPhase } from "./model";
import s from "./oggi.module.css";

/* ------------------------------------------------------------------ ring */

export interface RingProps {
  /** 0..100 fill; null = empty track with a dash. */
  value: number | null;
  /** What sits in the middle (defaults to the value). */
  display?: ReactNode;
  size: number;
  stroke: number;
  /** Small uppercase word under the number ("esecuz.", "carbo"). */
  sub?: string;
  label: string;
}

/** Progress ring of the mock-up `ring()`: track + gradient arc + soft glow, number in
 * the middle. Static (no count-up: read several times a day). */
export function Ring({ value, display, size, stroke, sub, label }: RingProps) {
  const id = useId().replace(/:/g, "");
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value == null ? 0 : Math.min(100, Math.max(0, value));
  const offset = c * (1 - pct / 100);
  return (
    <div className={s.ring} style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--brand-2)" />
            <stop offset="1" stopColor="var(--brand)" />
          </linearGradient>
          <filter id={`${id}f`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation={stroke * 0.6} />
          </filter>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
        {value != null && pct > 0 && (
          <>
            <circle className={s.ringGlow} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#${id}g)`} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={offset} filter={`url(#${id}f)`} />
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#${id}g)`} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={offset} />
          </>
        )}
      </svg>
      <div className={s.ringValue} aria-hidden="true">
        <div className="t-num" style={{ fontSize: Math.round(size * 0.3) }}>
          {display ?? (value == null ? "—" : Math.round(value))}
        </div>
        {sub && (
          <div className="t-lbl" style={{ fontSize: 12, marginTop: 2, textTransform: "none", letterSpacing: 0 }}>
            {sub}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ scrub */

type Point = readonly [x: number, y: number, label: string];

/** Drag across a chart to read it point by point (mock-up app.js): nearest point wins,
 * a crosshair and a tooltip follow the finger, a haptic tick every few points. A tap
 * (no drag) calls `onTap`. Arrow keys move the reading; Enter is the tap. */
function useScrub(ref: RefObject<HTMLDivElement | null>, points: readonly Point[], width: number, onTap?: () => void) {
  const [active, setActive] = useState<number | null>(null);
  const drag = useRef({ x: 0, moved: false, last: -1 });

  const nearest = (clientX: number) => {
    const el = ref.current;
    if (!el || points.length === 0) return null;
    const r = el.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * width;
    let bi = 0;
    let bd = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(p[0] - x);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    return bi;
  };

  const show = (i: number | null) => {
    if (i == null) return;
    if (i !== drag.current.last) {
      if (drag.current.last >= 0 && i % 3 === 0) tick(null);
      drag.current.last = i;
    }
    setActive(i);
  };

  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      drag.current = { x: e.clientX, moved: false, last: -1 };
      e.currentTarget.setPointerCapture(e.pointerId);
      show(nearest(e.clientX));
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== "mouse" && e.buttons === 0) return;
      if (Math.abs(e.clientX - drag.current.x) > 6) drag.current.moved = true;
      show(nearest(e.clientX));
    },
    onPointerUp: () => {
      const moved = drag.current.moved;
      setActive(null);
      drag.current.last = -1;
      if (!moved) onTap?.();
    },
    onPointerCancel: () => setActive(null),
    onPointerLeave: (e: PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse") setActive(null);
    },
    onBlur: () => setActive(null),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        if (onTap) {
          e.preventDefault();
          onTap();
        }
        return;
      }
      const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!delta || points.length === 0) return;
      e.preventDefault();
      setActive((cur) => Math.min(points.length - 1, Math.max(0, (cur ?? (delta > 0 ? -1 : points.length)) + delta)));
    },
  };
  return { active, handlers };
}

function Tip({ point, width, height }: { point: Point | null; width: number; height: number }) {
  return (
    <div
      className={s.tip}
      data-on={point ? "" : undefined}
      aria-live="polite"
      style={point ? { left: `clamp(56px, ${(point[0] / width) * 100}%, calc(100% - 56px))`, top: `${(point[1] / height) * 100}%` } : undefined}
    >
      {point?.[2]}
    </div>
  );
}

/* ------------------------------------------------------------------ relief */

export interface ReliefChartProps {
  phases: readonly SessionPhase[];
  height?: number;
  /** Pace tags over the hard plateaus. */
  tags?: boolean;
  /** Drag to explore + tap to open. */
  interactive?: boolean;
  onOpen?: () => void;
  /** Accessible name. */
  label: string;
  /** Dimmed "before" copy (Adatta preview). */
  muted?: boolean;
}

const W = 300;

/** The session as a landscape (mock-up `relief()`): smooth ramps between plateaus whose
 * height is the intensity of each step, area gradient, glow, pace tags on the hard
 * parts, minute axis. Built from the session's own steps. */
export function ReliefChart({ phases, height = 110, tags = true, interactive = true, onOpen, label, muted = false }: ReliefChartProps) {
  const id = useId().replace(/:/g, "");
  const H = height;
  const base = H - 18;
  const total = phases.reduce((a, p) => a + p.minutes, 0) || 1;
  const y = (l: number) => base - ((l + 0.7) / 5.7) * (base - 24);

  let x = 0;
  const flats: { a: number; b: number; y: number; x0: number; x1: number; p: SessionPhase }[] = [];
  for (const p of phases) {
    const x0 = x;
    const x1 = x + (p.minutes / total) * W;
    const r = Math.min(8, (x1 - x0) * 0.32);
    flats.push({ a: x0 + r, b: x1 - r, y: y(p.level), x0, x1, p });
    x = x1;
  }
  let d = "";
  let px = 0;
  let py = base;
  flats.forEach((f, i) => {
    if (i === 0) {
      d = `M0 ${f.y.toFixed(1)}`;
      px = 0;
      py = f.y;
    } else {
      const dx = (f.a - px) / 2;
      d += `C${(px + dx).toFixed(1)} ${py.toFixed(1)} ${(f.a - dx).toFixed(1)} ${f.y.toFixed(1)} ${f.a.toFixed(1)} ${f.y.toFixed(1)}`;
      px = f.a;
      py = f.y;
    }
    d += `L${f.b.toFixed(1)} ${f.y.toFixed(1)}`;
    px = f.b;
  });
  if (flats.length) d += `L${W} ${flats[flats.length - 1].y.toFixed(1)}`;
  const area = `${d}L${W} ${base}L0 ${base}Z`;

  const points: Point[] = flats.flatMap((f) =>
    [0.15, 0.5, 0.85].map((m) => [f.x0 + (f.x1 - f.x0) * m, f.y, `${f.p.label} · ${f.p.paced ? `${f.p.pace}${f.p.unit}` : f.p.pace}`] as const),
  );
  const ref = useRef<HTMLDivElement>(null);
  const scrub = useScrub(ref, points, W, onOpen);
  const pt = scrub.active != null ? points[scrub.active] : null;

  if (phases.length === 0) return null;
  const svg = (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className={s.svg} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--brand)" stopOpacity=".9" />
          <stop offset=".5" stopColor="var(--brand-2)" stopOpacity=".45" />
          <stop offset="1" stopColor="var(--brand-3)" stopOpacity=".04" />
        </linearGradient>
        <linearGradient id={`${id}l`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--brand)" />
          <stop offset="1" stopColor="var(--brand-2)" />
        </linearGradient>
        <filter id={`${id}g`} x="-10%" y="-30%" width="120%" height="160%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>
      <g opacity={muted ? 0.5 : 1}>
        <path d={d} fill="none" stroke="var(--brand)" strokeWidth="8" opacity=".35" filter={`url(#${id}g)`} />
        <path d={area} fill={`url(#${id}a)`} />
        <path d={d} fill="none" stroke={`url(#${id}l)`} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
      </g>
      {tags &&
        !muted &&
        flats
          .filter((f) => f.p.level >= 3.3 && f.x1 - f.x0 > 18)
          .map((f, i) => (
            <g key={i} transform={`translate(${((f.x0 + f.x1) / 2).toFixed(1)} ${(f.y - 11).toFixed(1)})`}>
              <rect x="-17" y="-10" width="34" height="16" rx="8" fill="var(--tag-bg)" />
              <text y="2" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--text)" className={s.svgNum}>
                {f.p.pace}
              </text>
            </g>
          ))}
      <line x1="0" x2={W} y1={base + 0.5} y2={base + 0.5} stroke="var(--border)" />
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <text key={f} x={(f * W).toFixed(1)} y={H - 3} fontSize="9.5" fill="var(--text-muted)" textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"} className={s.svgNum}>
          {Math.round(f * total)}′
        </text>
      ))}
      {pt && (
        <>
          <line x1={pt[0]} x2={pt[0]} y1="4" y2={base} stroke="var(--text)" strokeWidth="1" opacity=".3" />
          <circle cx={pt[0]} cy={pt[1]} r="5" fill="var(--brand)" stroke="var(--paper)" strokeWidth="2" />
        </>
      )}
    </svg>
  );
  if (!interactive) return <div className={s.chart}>{svg}</div>;
  return (
    <div ref={ref} className={s.chart} data-scrub="" role="button" tabIndex={0} aria-label={label} data-track="today.relief" {...scrub.handlers}>
      {svg}
      <Tip point={pt} width={W} height={H} />
    </div>
  );
}

/* ------------------------------------------------------------------ line */

export interface LineChartProps {
  values: readonly number[];
  height?: number;
  min?: number;
  max?: number;
  /** Smaller is better (pace): drawn upside down. */
  invert?: boolean;
  /** Shaded band [a, b, label] in value units. */
  band?: readonly [number, number, string] | null;
  xLabels: readonly [string, string];
  format: (value: number, index: number) => string;
  label: string;
  /** Tap opens a detail. */
  onOpen?: () => void;
}

function smooth(P: readonly (readonly [number, number])[], t = 0.18): string {
  let d = `M${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)}`;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] ?? P[i];
    const p1 = P[i];
    const p2 = P[i + 1];
    const p3 = P[i + 2] ?? p2;
    d += `C${(p1[0] + (p2[0] - p0[0]) * t).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) * t).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) * t).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) * t).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

/** Smooth line with area, dashed guides, optional band, drag to read (mock-up
 * `lineChart()`). */
export function LineChart({ values, height = 130, min, max, invert = false, band, xLabels, format, label, onOpen }: LineChartProps) {
  const id = useId().replace(/:/g, "");
  const H = height;
  const n = values.length;
  const mn = min ?? Math.min(...values);
  const mx = max ?? Math.max(...values);
  const xOf = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const yOf = (v: number) => {
    const t = (v - mn) / (mx - mn || 1);
    return 8 + (invert ? t : 1 - t) * (H - 28);
  };
  const P = values.map((v, i) => [xOf(i), yOf(v)] as const);
  const points: Point[] = P.map((p, i) => [p[0], p[1], format(values[i], i)] as const);
  const ref = useRef<HTMLDivElement>(null);
  const scrub = useScrub(ref, points, W, onOpen);
  if (n < 2) return null;
  const line = smooth(P);
  const pt = scrub.active != null ? points[scrub.active] : null;
  const bandTop = band ? Math.min(yOf(band[0]), yOf(band[1])) : 0;
  return (
    <div ref={ref} className={s.chart} data-scrub="" role={onOpen ? "button" : "group"} tabIndex={0} aria-label={label} {...scrub.handlers}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" className={s.svg} aria-hidden="true">
        <defs>
          <linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--brand)" stopOpacity=".42" />
            <stop offset="1" stopColor="var(--brand-3)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}l`} x1="0" x2="1">
            <stop offset="0" stopColor="var(--brand-3)" />
            <stop offset=".55" stopColor="var(--brand-2)" />
            <stop offset="1" stopColor="var(--brand)" />
          </linearGradient>
          <filter id={`${id}g`} x="-5%" y="-30%" width="110%" height="160%">
            <feGaussianBlur stdDeviation="3.5" />
          </filter>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <line key={f} x1="0" x2={W} y1={8 + f * (H - 28)} y2={8 + f * (H - 28)} stroke="var(--border)" strokeDasharray="2 5" />
        ))}
        {band && (
          <>
            <rect x="0" y={bandTop} width={W} height={Math.max(2, Math.abs(yOf(band[1]) - yOf(band[0])))} fill="var(--text)" opacity=".06" rx="4" />
            <text x={W - 2} y={bandTop - 4} fontSize="9" textAnchor="end" fill="var(--text-muted)" className={s.svgNum}>
              {band[2]}
            </text>
          </>
        )}
        <path d={`${line}L${xOf(n - 1)} ${H - 20}L0 ${H - 20}Z`} fill={`url(#${id}a)`} />
        <path d={line} fill="none" stroke={`url(#${id}l)`} strokeWidth="6" opacity=".45" filter={`url(#${id}g)`} />
        <path d={line} fill="none" stroke={`url(#${id}l)`} strokeWidth="2.4" strokeLinecap="round" />
        <text x="0" y={H - 4} fontSize="9.5" fill="var(--text-muted)" className={s.svgNum}>
          {xLabels[0]}
        </text>
        <text x={W} y={H - 4} fontSize="9.5" textAnchor="end" fill="var(--text-muted)" className={s.svgNum}>
          {xLabels[1]}
        </text>
        {pt && (
          <>
            <line x1={pt[0]} x2={pt[0]} y1="4" y2={H - 20} stroke="var(--text)" strokeWidth="1" opacity=".3" />
            <circle cx={pt[0]} cy={pt[1]} r="5" fill="var(--brand)" stroke="var(--paper)" strokeWidth="2" />
          </>
        )}
      </svg>
      <Tip point={pt} width={W} height={H} />
    </div>
  );
}
