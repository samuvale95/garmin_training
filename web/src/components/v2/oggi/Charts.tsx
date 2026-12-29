"use client";

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { tick } from "@/lib/haptics";
import type { SessionPhase } from "./model";
import { paceTags } from "./screen";
import { useScrub } from "./useScrub";
import s from "./oggi.module.css";
import t from "./today.module.css";

/* Every chart of Oggi and of its sheets. They are read the same way (`useScrub`): the
   cursor on a computer, a horizontal drag or a held finger on a phone, arrows from the
   keyboard. */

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

/* ------------------------------------------------------------------ reading */

const W = 300;

interface ScrubProps {
  /** 0..1 along the time axis; null = at rest. */
  position: number | null;
  onRead: (fraction: number) => void;
  onClear: () => void;
  onOpen?: () => void;
  /** Discrete elements the arrows walk through. */
  count: number;
  index: number | null;
  onIndex: (index: number | null) => void;
  label: string;
  valueText: string;
  track?: string;
}

function useSlider({ onRead, onClear, onOpen, count, index, onIndex, label, valueText, track }: ScrubProps) {
  const pointer = useScrub(onRead, onClear);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      if (!onOpen) return;
      e.preventDefault();
      onOpen();
      return;
    }
    if (e.key === "Escape") return onClear();
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    const next = e.key === "Home" ? 0 : e.key === "End" ? count - 1 : step ? (index ?? (step > 0 ? -1 : count)) + step : null;
    if (next == null) return;
    e.preventDefault();
    onIndex(Math.min(count - 1, Math.max(0, next)));
  };
  return {
    ...pointer,
    onClick: onOpen,
    onKeyDown,
    onBlur: onClear,
    role: "slider",
    tabIndex: 0,
    "aria-label": label,
    "aria-orientation": "horizontal" as const,
    "aria-valuemin": 1,
    "aria-valuemax": count,
    "aria-valuenow": (index ?? 0) + 1,
    "aria-valuetext": valueText,
    "data-track": track,
    "data-scrubbing": index != null || undefined,
  };
}

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

/** The vertical line, the dot on the curve and the knob to drag. */
function Cursor({ x, y, base, height, idle }: { x: number; y: number; base: number; height: number; idle: boolean }) {
  return (
    <span className={t.cursor} style={{ left: pct(x, W) }} data-idle={idle || undefined} aria-hidden="true">
      {!idle && (
        <>
          <i className={t.cursorLine} style={{ top: pct(y, height), bottom: pct(height - base, height) }} />
          <i className={t.cursorDot} style={{ top: pct(y, height) }} />
        </>
      )}
      <i className={t.knob} style={{ top: pct(base, height) }}>
        <svg width="14" height="8" viewBox="0 0 14 8">
          <path d="M4 1 1 4l3 3M10 1l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </i>
    </span>
  );
}

/* ------------------------------------------------------------------ relief */

interface ReliefPlotProps {
  phases: readonly SessionPhase[];
  height: number;
  active: number | null;
  position: number | null;
  tags?: boolean;
  /** Dimmed "before" copy (Adatta preview). */
  muted?: boolean;
  knob?: boolean;
}

/** Ramps between plateaus whose height is the intensity of each step. */
function reliefShape(phases: readonly SessionPhase[], height: number, knob = true) {
  const tall = height >= 130;
  // Sotto la curva resta lo spazio per la maniglia: non deve coprire i minuti.
  const base = height - (tall ? 34 : knob ? 26 : 18);
  const total = phases.reduce((a, p) => a + p.minutes, 0) || 1;
  const y = (level: number) => base - ((level + 0.7) / 5.7) * (base - (tall ? 28 : 12));
  let x = 0;
  const flats = phases.map((p) => {
    const x0 = x;
    const x1 = x + (p.minutes / total) * W;
    const r = Math.min(8, (x1 - x0) * 0.32);
    x = x1;
    return { a: x0 + r, b: x1 - r, y: y(p.level), x0, x1, p };
  });
  let d = "";
  let px = 0;
  let py = base;
  flats.forEach((f, i) => {
    if (i === 0) d = `M0 ${f.y.toFixed(1)}`;
    else {
      const dx = (f.a - px) / 2;
      d += `C${(px + dx).toFixed(1)} ${py.toFixed(1)} ${(f.a - dx).toFixed(1)} ${f.y.toFixed(1)} ${f.a.toFixed(1)} ${f.y.toFixed(1)}`;
    }
    d += `L${f.b.toFixed(1)} ${f.y.toFixed(1)}`;
    px = f.b;
    py = f.y;
  });
  if (flats.length) d += `L${W} ${flats[flats.length - 1].y.toFixed(1)}`;
  return { base, total, flats, d, area: `${d}L${W} ${base}L0 ${base}Z` };
}

function ReliefPlot({ phases, height, active, position, tags = true, muted = false, knob = true }: ReliefPlotProps) {
  const id = useId().replace(/:/g, "");
  const { base, total, flats, d, area } = reliefShape(phases, height, knob);
  const on = active == null ? null : flats[active];
  const at = position;

  return (
    <>
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className={t.chartSvg} opacity={muted ? 0.5 : 1} aria-hidden="true">
        <defs>
          <linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--brand)" stopOpacity=".5" />
            <stop offset=".55" stopColor="var(--brand-2)" stopOpacity=".24" />
            <stop offset="1" stopColor="var(--brand-3)" stopOpacity=".03" />
          </linearGradient>
          <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--brand)" />
            <stop offset="1" stopColor="var(--brand-2)" stopOpacity=".55" />
          </linearGradient>
          <filter id={`${id}g`} x="-10%" y="-30%" width="120%" height="160%">
            <feGaussianBlur stdDeviation="5" />
          </filter>
          {on && (
            <clipPath id={`${id}c`}>
              <rect x={on.x0} y="0" width={on.x1 - on.x0} height={base} />
            </clipPath>
          )}
        </defs>
        <path d={d} fill="none" stroke="var(--brand)" strokeWidth="8" opacity={on ? 0.14 : 0.3} filter={`url(#${id}g)`} />
        <path d={area} fill={`url(#${id}a)`} opacity={on ? 0.55 : 1} />
        <path d={d} fill="none" stroke="var(--brand-2)" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" opacity={on ? 0.45 : 1} />
        {on && (
          <g clipPath={`url(#${id}c)`} data-active-phase={active}>
            <path d={area} fill={`url(#${id}f)`} />
            <path d={d} fill="none" stroke="var(--brand)" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </g>
        )}
        <line x1="0" x2={W} y1={base + 0.5} y2={base + 0.5} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
      </svg>
      {tags &&
        !muted &&
        paceTags(phases).map(({ index, x }) => (
          <span key={index} className={t.tag} data-dim={(active != null && active !== index) || undefined} style={{ left: pct(x, W), top: pct(flats[index].y - 6, height) }} aria-hidden="true">
            {flats[index].p.pace}
            <span className={t.tagUnit}>{flats[index].p.unit}</span>
          </span>
        ))}
      <span className={t.axis} aria-hidden="true">
        <span>0 min</span>
        <span>{Math.round(total / 2)} min</span>
        <span>{Math.round(total)} min</span>
      </span>
      {knob && (at == null ? <Cursor x={0} y={base} base={base} height={height} idle /> : <Cursor x={at * W} y={flats.find((f) => at * W <= f.x1)?.y ?? base} base={base} height={height} idle={false} />)}
    </>
  );
}

/** The session profile of Oggi: the reading is held by the card, above the chart. */
export function Relief({ phases, active, ...scrub }: ScrubProps & { phases: readonly SessionPhase[]; active: number | null }) {
  const slider = useSlider(scrub);
  if (phases.length === 0) return null;
  return (
    <div className={t.chart} {...slider}>
      <ReliefPlot phases={phases} height={150} active={active} position={scrub.position} />
    </div>
  );
}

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

/** The same profile on its own, in a sheet: the phase being read is named in a tooltip. */
export function ReliefChart({ phases, height = 110, tags = true, interactive = true, onOpen, label, muted = false }: ReliefChartProps) {
  if (phases.length === 0) return null;
  if (!interactive)
    return (
      <div className={t.plot} style={{ height }} role="img" aria-label={label}>
        <ReliefPlot phases={phases} height={height} active={null} position={null} tags={tags} muted={muted} knob={false} />
      </div>
    );
  return <ScrubbedRelief phases={phases} height={height} tags={tags} onOpen={onOpen} label={label} muted={muted} />;
}

function ScrubbedRelief({ phases, height, tags, onOpen, label, muted }: Required<Pick<ReliefChartProps, "phases" | "height" | "tags" | "label" | "muted">> & { onOpen?: () => void }) {
  const [position, setPosition] = useState<number | null>(null);
  const { flats, total, base } = reliefShape(phases, height);
  const indexAt = (fraction: number) => Math.max(0, flats.findIndex((f) => fraction * W < f.x1));
  const index = position == null ? null : indexAt(position);
  const phase = index == null ? null : phases[index];
  const text = phase ? `${phase.label} · ${phase.paced ? `${phase.pace}${phase.unit}` : phase.pace}` : "";
  const slider = useSlider({
    position,
    count: phases.length,
    index,
    label,
    valueText: text || `Intera seduta, ${Math.round(total)} minuti`,
    onOpen,
    onRead: (fraction) => {
      if (indexAt(fraction) !== index) tick(null);
      setPosition(fraction);
    },
    onClear: () => setPosition(null),
    onIndex: (i) => setPosition(i == null ? null : (flats[i].x0 + flats[i].x1) / 2 / W),
  });
  return (
    <div className={t.chart} style={{ height }} {...slider}>
      <ReliefPlot phases={phases} height={height} active={index} position={position} tags={tags} muted={muted} />
      <Tip point={phase && position != null ? [position * W, flats[index!].y, text] : null} width={W} height={base} />
    </div>
  );
}

type Point = readonly [x: number, y: number, label: string];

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

/* ------------------------------------------------------------------ pace */

/** The run minute by minute on Oggi, with the target band; read from above like Relief. */
export function PaceLine({ values, band, bandLabel, minutes, ...scrub }: ScrubProps & { values: readonly number[]; band: readonly [number, number] | null; bandLabel: string | null; minutes: number }) {
  const id = useId().replace(/:/g, "");
  const slider = useSlider(scrub);
  const height = 150;
  const base = 116;
  const n = values.length;
  if (n < 2) return null;
  const min = Math.min(...values, band?.[1] ?? Infinity) - 10;
  const max = Math.max(...values, band?.[0] ?? -Infinity) + 10;
  const xOf = (i: number) => (i / (n - 1)) * W;
  // Ritmo: meno è meglio, quindi i valori bassi stanno in alto.
  const yOf = (v: number) => 22 + ((v - min) / (max - min || 1)) * (base - 26);
  const line = values.map((v, i) => `${i ? "L" : "M"}${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join("");
  const i = scrub.index;
  const top = band ? Math.min(yOf(band[0]), yOf(band[1])) : 0;

  return (
    <div className={t.chart} {...slider}>
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className={t.chartSvg} aria-hidden="true">
        <defs>
          <linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--brand)" stopOpacity=".4" />
            <stop offset="1" stopColor="var(--brand-3)" stopOpacity="0" />
          </linearGradient>
          {i != null && (
            <clipPath id={`${id}c`}>
              <rect x="0" y="0" width={xOf(i)} height={base} />
            </clipPath>
          )}
        </defs>
        {band && <rect x="0" y={top} width={W} height={Math.max(2, Math.abs(yOf(band[1]) - yOf(band[0])))} fill="var(--text)" opacity=".08" />}
        <path d={`${line}L${W} ${base}L0 ${base}Z`} fill={`url(#${id}a)`} opacity={i == null ? 1 : 0.55} />
        <path d={line} fill="none" stroke="var(--brand-2)" strokeWidth="2.2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" opacity={i == null ? 1 : 0.45} />
        {i != null && <path d={line} fill="none" stroke="var(--brand)" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" clipPath={`url(#${id}c)`} />}
        <line x1="0" x2={W} y1={base + 0.5} y2={base + 0.5} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
      </svg>
      {bandLabel && (
        <span className={t.bandLabel} style={{ top: pct(top, height) }} aria-hidden="true">
          {bandLabel}
        </span>
      )}
      <span className={t.axis} aria-hidden="true">
        <span>0 min</span>
        <span>{Math.round(minutes / 2)} min</span>
        <span>{Math.round(minutes)} min</span>
      </span>
      {i == null ? <Cursor x={0} y={base} base={base} height={height} idle /> : <Cursor x={xOf(i)} y={yOf(values[i])} base={base} height={height} idle={false} />}
    </div>
  );
}

/* ------------------------------------------------------------------ line */

export interface LineChartProps {
  values: readonly number[];
  height?: number;
  xLabels: readonly [string, string];
  format: (value: number, index: number) => string;
  label: string;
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

/** Smooth line with area and dashed guides, drag to read (mock-up `lineChart()`): the food
 * diary's history. */
export function LineChart({ values, height = 130, xLabels, format, label }: LineChartProps) {
  const id = useId().replace(/:/g, "");
  const H = height;
  const n = values.length;
  const mn = Math.min(...values);
  const mx = Math.max(...values);
  const xOf = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const yOf = (v: number) => {
    const t = (v - mn) / (mx - mn || 1);
    return 8 + (1 - t) * (H - 28);
  };
  const P = values.map((v, i) => [xOf(i), yOf(v)] as const);
  const points: Point[] = P.map((p, i) => [p[0], p[1], format(values[i], i)] as const);
  const [active, setActive] = useState<number | null>(null);
  const read = (next: number | null) => {
    if (next != null && active != null && next !== active && next % 3 === 0) tick(null);
    setActive(next);
  };
  const scrub = useScrub((fraction) => read(Math.round(fraction * (n - 1))), () => setActive(null));
  if (n < 2) return null;
  const line = smooth(P);
  const pt = active != null ? points[active] : null;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    setActive((cur) => Math.min(n - 1, Math.max(0, (cur ?? (delta > 0 ? -1 : n)) + delta)));
  };
  return (
    <div className={s.chart} data-scrub="" role="group" tabIndex={0} aria-label={label} {...scrub} onKeyDown={onKeyDown} onBlur={() => setActive(null)}>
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
