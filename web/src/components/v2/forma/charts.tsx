"use client";

/* SVG charts for Forma e corse (W1-F), drawn like the mock-up's kit.js helpers
 * (lineChart, kmBars, adherence, split8020, ruler, zones, ring): tokens --brand /
 * --brand-2 / --brand-3, direct labels, no legends, tabular numerals, and a text
 * alternative on every chart. They only draw what they are given: every value comes
 * from the caller, which says which endpoint it read. */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import s from "./forma.module.css";

/** Catmull-Rom → cubic Bézier, the mock-up's `smooth()` (tension .18). */
function smooth(P: [number, number][], t = 0.18): string {
  if (P.length === 0) return "";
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

export interface LineChartProps {
  values: number[];
  /** Points after this many are a projection (dashed). */
  future?: number;
  /** Index of "today" (dot + "Oggi" label when there is a projection). */
  today?: number | null;
  height?: number;
  min?: number;
  max?: number;
  /** Lower value drawn higher (pace, race time). */
  invert?: boolean;
  /** Tooltip text for one point. */
  format: (value: number, index: number) => string;
  /** Left and right x-axis labels. */
  xLabels: [string, string];
  /** Accessible summary of what the chart shows (read instead of the drawing). */
  summary: string;
  /** Softer palette (sleep): --brand-3 → --brand-2. */
  soft?: boolean;
  /** Tap without drag (forma → details sheet). */
  onTap?: () => void;
  tapLabel?: string;
  track?: string;
}

/** Drawing width = the box's real width, so labels keep their 11px size from 360 to
 * 1440 instead of scaling with a fixed viewBox. 300 until measured. */
function useChartWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(300);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const next = Math.round(entries[0].contentRect.width);
      if (next > 0) setW(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Smoothed line with glow, gradient area, optional dashed projection and today dot;
 * drag (or arrow keys) to scrub with a tooltip. */
export function LineChart({ values, future = 0, today = null, height = 130, min, max, invert = false, format, xLabels, summary, soft = false, onTap, tapLabel, track }: LineChartProps) {
  const id = useId().replace(/:/g, "");
  const [ref, W] = useChartWidth<HTMLDivElement>();
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const H = height;
  const n = values.length;
  const mn = min ?? Math.min(...values);
  const mx = max ?? Math.max(...values);
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => {
    const t = (v - mn) / (mx - mn || 1);
    return 8 + (invert ? t : 1 - t) * (H - 28);
  };
  const P = values.map((v, i) => [x(i), y(v)] as [number, number]);
  const split = n - future;
  const past = smooth(P.slice(0, split));
  const fut = future > 0 ? smooth(P.slice(split - 1)) : "";
  const c1 = soft ? "var(--brand-2)" : "var(--brand)";
  const c2 = soft ? "var(--brand-3)" : "var(--brand-2)";

  function indexAt(clientX: number): number {
    const box = ref.current?.getBoundingClientRect();
    if (!box || n === 0) return 0;
    const rel = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    return Math.round(rel * (n - 1));
  }
  function onDown(e: PointerEvent<HTMLDivElement>) {
    start.current = { x: e.clientX, y: e.clientY, moved: false };
    setActive(indexAt(e.clientX));
  }
  function onMove(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && !start.current) {
      setActive(indexAt(e.clientX));
      return;
    }
    if (!start.current) return;
    if (Math.abs(e.clientX - start.current.x) > 6) start.current.moved = true;
    setActive(indexAt(e.clientX));
  }
  function onUp() {
    const tapped = start.current && !start.current.moved;
    start.current = null;
    setActive(null);
    if (tapped && onTap) onTap();
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const from = active ?? (today ?? n - 1);
      setActive(Math.min(n - 1, Math.max(0, from + (e.key === "ArrowRight" ? 1 : -1))));
    } else if ((e.key === "Enter" || e.key === " ") && onTap) {
      e.preventDefault();
      onTap();
    } else if (e.key === "Escape") {
      setActive(null);
    }
  }

  if (n < 2) return null;
  const tipX = active != null ? (x(active) / W) * 100 : 0;
  return (
    <div
      ref={ref}
      className={s.chart}
      data-interactive=""
      data-on={active != null || undefined}
      role={onTap ? "button" : "img"}
      tabIndex={0}
      aria-label={onTap && tapLabel ? `${summary} ${tapLabel}` : summary}
      data-track={track}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => {
        start.current = null;
        setActive(null);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") {
          start.current = null;
          setActive(null);
        }
      }}
      onKeyDown={onKey}
      onBlur={() => setActive(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={c1} stopOpacity="0.42" />
            <stop offset="1" stopColor="var(--brand-3)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}l`} x1="0" x2="1">
            <stop offset="0" stopColor="var(--brand-3)" />
            <stop offset="0.55" stopColor={c2} />
            <stop offset="1" stopColor={c1} />
          </linearGradient>
          <filter id={`${id}g`} x="-5%" y="-30%" width="110%" height="160%">
            <feGaussianBlur stdDeviation="3.5" />
          </filter>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <line key={f} className={s.grid} x1="0" x2={W} y1={8 + f * (H - 28)} y2={8 + f * (H - 28)} />
        ))}
        <path className={s.fadeIn} d={`${past}L${x(split - 1)} ${H - 20}L0 ${H - 20}Z`} fill={`url(#${id}a)`} />
        <g className={s.reveal}>
          <path d={past} fill="none" stroke={`url(#${id}l)`} strokeWidth="6" opacity="0.45" filter={`url(#${id}g)`} />
          <path d={past} fill="none" stroke={`url(#${id}l)`} strokeWidth="2.4" strokeLinecap="round" />
          {fut && <path d={fut} fill="none" stroke={c1} strokeWidth="2" strokeDasharray="1 5" strokeLinecap="round" />}
        </g>
        {today != null && today < n && (
          <>
            <circle cx={x(today)} cy={y(values[today])} r="9" fill="var(--brand)" opacity="0.25" />
            <circle cx={x(today)} cy={y(values[today])} r="4.5" fill="var(--brand)" stroke="var(--paper)" strokeWidth="2" />
          </>
        )}
        {active != null && (
          <g className={s.cursor}>
            <line x1={x(active)} x2={x(active)} y1="4" y2={H - 20} stroke="var(--text)" strokeWidth="1" />
            <circle cx={x(active)} cy={y(values[active])} r="5" fill="var(--brand)" stroke="var(--paper)" strokeWidth="2" />
          </g>
        )}
        <text className={s.chartLabel} x="0" y={H - 4}>{xLabels[0]}</text>
        {today != null && future > 0 && (
          <text className={s.chartLabelStrong} x={W - x(today) < 80 ? x(today) + 12 : x(today)} y={H - 4} textAnchor={W - x(today) < 80 ? "end" : "middle"}>Oggi</text>
        )}
        <text className={s.chartLabel} x={W} y={H - 4} textAnchor="end">{xLabels[1]}</text>
      </svg>
      <div className={s.tip} style={{ left: `${tipX}%` }} aria-live="polite">
        {active != null ? format(values[active], active) : ""}
      </div>
    </div>
  );
}

/** Weekly bars (mock-up kmBars): the highlighted bar carries its value as a direct label. */
export function KmBars({ values, highlight, labels, summary, unit = "km" }: { values: number[]; highlight: number; labels: string[]; summary: string; unit?: string }) {
  const id = useId().replace(/:/g, "");
  const [box, W] = useChartWidth<HTMLElement>();
  const H = 100;
  const mx = Math.max(1, ...values);
  const gap = 8;
  const step = W / values.length;
  const bw = Math.min(56, step - gap);
  return (
    <figure ref={box} style={{ margin: "10px 0 0" }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", overflow: "visible" }} role="img" aria-label={summary}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--brand)" />
            <stop offset="1" stopColor="var(--brand-2)" stopOpacity="0.4" />
          </linearGradient>
        </defs>
        {values.map((v, i) => {
          const h = Math.max(4, (v / mx) * (H - 40));
          const bx = i * step + (step - bw) / 2;
          return (
            <g key={i}>
              <rect className={s.bar} style={{ animationDelay: `${i * 40}ms` }} x={bx} y={H - 18 - h} width={bw} height={h} rx={Math.min(8, bw / 2)} fill={i === highlight ? `url(#${id})` : "var(--track-strong)"} />
              {i === highlight && (
                <text className={s.chartLabelStrong} x={bx + bw / 2} y={H - 24 - h} textAnchor="middle">
                  {fmtNumber(v)}{unit === "%" ? "" : " "}{unit}
                </text>
              )}
              <text className={s.chartLabel} x={bx + bw / 2} y={H - 4} textAnchor="middle">{labels[i]}</text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export type DayState = "fatta" | "extra" | "saltata" | "riposo" | "oggi" | "futuro";
const DAY_WORD: Record<DayState, string> = { fatta: "fatta", extra: "fuori piano", saltata: "saltata", riposo: "riposo", oggi: "oggi, da fare", futuro: "da venire" };

/** Day squares, Monday first (mock-up adherence()). */
export function AdherenceGrid({ days }: { days: { date: string; state: DayState }[] }) {
  return (
    <>
      <ol className={s.adh} aria-label="Giorni, dal lunedì">
        {days.map((d, i) => (
          <li key={d.date} style={{ display: "contents" }}>
            <span className={s.sq} data-s={d.state} style={{ animationDelay: `${i * 25}ms` }} title={`${d.date}: ${DAY_WORD[d.state]}`}>
              <span className="sr-only">{`${d.date}: ${DAY_WORD[d.state]}`}</span>
            </span>
          </li>
        ))}
      </ol>
      <ul className={s.legend} aria-hidden="true">
        <li><i className={s.sq} data-s="fatta" />fatta</li>
        <li><i className={s.sq} data-s="extra" />fuori piano</li>
        <li><i className={s.sq} data-s="saltata" />saltata</li>
        <li><i className={s.sq} data-s="riposo" />riposo</li>
      </ul>
    </>
  );
}

/** Easy / medium / hard share bar (mock-up split8020). Shares are 0–1. */
export function IntensitySplit({ easy, mid, hard }: { easy: number; mid: number; hard: number }) {
  const pct = (v: number) => Math.round(v * 100);
  return (
    <>
      <div className={s.split} role="img" aria-label={`${pct(easy)}% facile, ${pct(mid)}% medio, ${pct(hard)}% forte`}>
        <i className={s.splitEasy} style={{ flex: Math.max(easy, 0.01) }} />
        <i className={s.splitMid} style={{ flex: Math.max(mid, 0.01) }} />
        <i className={s.splitHard} style={{ flex: Math.max(hard, 0.01) }} />
      </div>
      <div className={s.splitLabels} aria-hidden="true">
        <span><b>{pct(easy)}%</b>facile</span>
        <span><b>{pct(mid)}%</b>medio</span>
        <span><b>{pct(hard)}%</b>forte</span>
      </div>
    </>
  );
}

/** Honest ruler (mock-up ruler()): the target is the centre, "now" sits left (faster)
 * or right (slower) of it, on a ±range scale that always contains both. The labels are
 * HTML on their own rows: the flag cannot cover them and they cannot leave the card. */
export function Ruler({ gapSeconds, nowLabel, targetLabel }: { gapSeconds: number; nowLabel: string; targetLabel: string }) {
  const [box, W] = useChartWidth<HTMLDivElement>();
  const range = Math.max(300, Math.ceil((Math.abs(gapSeconds) * 1.25) / 60) * 60);
  const xT = W / 2;
  const xNow = Math.min(W - 8, Math.max(8, xT + (gapSeconds / range) * (W / 2)));
  const at = (xNow / W) * 100;
  const lo = Math.min(xT, xNow);
  const minutes = Math.round(range / 60);
  return (
    <div ref={box} className={s.ruler} role="img" aria-label={`${nowLabel}. ${targetLabel}.`}>
      {/* left and translateX by the same share: the label stays over the dot and inside the box. */}
      <span className={s.rulerNow} style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}>{nowLabel}</span>
      <svg viewBox={`0 0 ${W} 40`} width="100%" height="40" style={{ display: "block", overflow: "visible" }} aria-hidden="true">
        <rect x="0" y="21" width={W} height="6" rx="3" fill="var(--track)" />
        <rect x={lo} y="21" width={Math.abs(xNow - xT)} height="6" rx="3" fill="var(--brand-2)" opacity="0.8" />
        {Array.from({ length: 11 }, (_, i) => (
          <line key={i} x1={(i * W) / 10} x2={(i * W) / 10} y1={i % 5 ? 31 : 30} y2={i % 5 ? 35 : 39} stroke="var(--text-muted)" />
        ))}
        {/* The flag stands on the target; "now" is drawn after it, so on the target it sits at its foot. */}
        <line x1={xT} x2={xT} y1="2" y2="24" stroke="var(--brand)" strokeWidth="2" />
        <path d={`M${xT} 2h14l-3 4 3 4h-14z`} fill="var(--brand)" />
        <circle cx={xNow} cy="24" r="7" fill="var(--brand)" stroke="var(--paper)" strokeWidth="2.5" />
      </svg>
      <div className={s.rulerFoot}>
        <span>−{minutes}′</span>
        <b>{targetLabel}</b>
        <span>+{minutes}′</span>
      </div>
    </div>
  );
}

/** Time per zone as horizontal bars with the share at the end (mock-up zones()). */
export function ZoneBars({ zones }: { zones: { label: string; sub?: string; seconds: number }[] }) {
  const total = zones.reduce((a, z) => a + z.seconds, 0) || 1;
  const top = Math.max(1, ...zones.map((z) => z.seconds));
  const fills = zones.length > 3
    ? ["var(--brand-3)", "var(--brand-2)", "var(--brand)", "var(--warn)", "var(--danger)"]
    : ["var(--brand-3)", "var(--brand-2)", "var(--brand)"];
  return (
    <ul className={s.zones}>
      {zones.map((z, i) => (
        <li key={z.label} className={s.zr}>
          <span>{z.label}{z.sub && <small className={s.zs}>{z.sub}</small>}</span>
          <span className={s.zt} aria-hidden="true">
            <i className={s.zb} style={{ width: `${(z.seconds / top) * 100}%`, background: fills[Math.min(i, fills.length - 1)], animationDelay: `${i * 40}ms` }} />
          </span>
          <span className={s.num}>{Math.round((z.seconds / total) * 100)}%</span>
        </li>
      ))}
    </ul>
  );
}

/** Score ring (mock-up ring()): gradient stroke with a soft glow copy. */
export function Ring({ value, size, stroke, sub, label }: { value: number; size: number; stroke: number; sub?: string; label: string }) {
  const id = useId().replace(/:/g, "");
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const o = c * (1 - Math.min(100, Math.max(0, value)) / 100);
  return (
    <div className={s.ring} style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--brand-2)" />
            <stop offset="1" stopColor="var(--brand)" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
        <circle className={s.ringGlow} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#${id})`} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={o} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#${id})`} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={o} />
      </svg>
      <div className={s.ringVal} aria-hidden="true">
        <span className={s.num} style={{ fontSize: size * 0.3 }}>{Math.round(value)}</span>
        {sub && <span className="t-lbl" style={{ fontSize: Math.max(12, size * 0.1) }}>{sub}</span>}
      </div>
    </div>
  );
}

export function fmtNumber(v: number, digits = 1): string {
  return v.toLocaleString("it-IT", { maximumFractionDigits: digits });
}
