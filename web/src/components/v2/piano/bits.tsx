"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/v2";
import { dis } from "@/lib/disabled";
import type { Segment } from "./sessionInfo";
import s from "./piano.module.css";

/** Progress ring (mock-up `ring()`): track + brand arc, value in the middle. */
export function Ring({ pct, size = 66, stroke = 7, sub, value, label }: { pct: number; size?: number; stroke?: number; sub?: string; value?: ReactNode; label: string }) {
  const clamped = Math.max(0, Math.min(100, pct));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className={s.ring} style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} aria-hidden="true">
        <circle className={s.ringTrack} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
        {clamped > 0 && (
          <circle className={s.ringArc} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - clamped / 100)} />
        )}
      </svg>
      <span className={s.ringVal} aria-hidden="true">
        <b style={{ fontSize: Math.round(size * 0.3) }}>{value ?? Math.round(clamped)}</b>
        {sub && <small>{sub}</small>}
      </span>
    </div>
  );
}

/** Volume bars (mock-up `kmBars()`): one bar per value, the current one in brand. */
export function Bars({ values, current = 0, axis, label }: { values: number[]; current?: number | null; axis?: string[]; label: string }) {
  const max = Math.max(1, ...values);
  return (
    <div>
      <div className={s.bars} role="img" aria-label={label}>
        {values.map((v, i) => (
          <i key={i} data-cur={i === current || undefined} style={{ height: `${Math.max(8, (v / max) * 100)}%` }} />
        ))}
      </div>
      {axis && (
        <div className={s.barsAxis} aria-hidden="true">
          {axis.map((a, i) => (
            <span key={i}>{a}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Session profile (mock-up `relief()`): one step per segment, height from target pace
 * (faster = higher), area fill under the line. Segments without a pace sit at an easy level. */
export function Relief({ segments, height = 110, labels = true }: { segments: Segment[]; height?: number; labels?: boolean }) {
  const W = 300;
  const total = segments.reduce((a, x) => a + x.minutes, 0);
  if (total <= 0) return null;
  const paces = segments.map((x) => x.pace).filter((p): p is number => p != null);
  const slow = paces.length ? Math.max(...paces) + 30 : 420;
  const fast = paces.length ? Math.min(...paces) : 300;
  const base = height - (labels ? 20 : 4);
  const top = 22;
  const y = (pace: number | null) => {
    const p = pace ?? slow - 15;
    const t = slow === fast ? 0.5 : (slow - p) / (slow - fast);
    return base - 8 - t * (base - 8 - top);
  };
  let x = 0;
  const pts: [number, number][] = [];
  let tag: { x: number; y: number; text: string } | null = null;
  let best = Infinity;
  for (const seg of segments) {
    const w = (seg.minutes / total) * W;
    const yy = y(seg.pace);
    pts.push([x, yy], [x + w, yy]);
    if (seg.pace != null && seg.paceLabel && seg.pace < best) {
      best = seg.pace;
      tag = { x: x + w / 2, y: yy - 8, text: seg.paceLabel };
    }
    x += w;
  }
  const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  const area = `${line} L${W} ${base} L0 ${base} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ x: f * W, t: `${Math.round(f * total)}′` }));
  return (
    <svg className={s.relief} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`Profilo della seduta, ${Math.round(total)} minuti`}>
      <defs>
        <linearGradient id="piano-relief-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--brand)" stopOpacity="0.9" />
          <stop offset="1" stopColor="var(--brand-3)" stopOpacity="0.15" />
        </linearGradient>
      </defs>
      <path className={s.reliefArea} d={area} />
      <path className={s.reliefLine} d={line} />
      <line x1="0" x2={W} y1={base} y2={base} stroke="var(--border)" />
      {labels && tag && (
        <text className={s.reliefTag} x={Math.min(W - 16, Math.max(16, tag.x))} y={Math.max(10, tag.y)} textAnchor="middle">
          {tag.text}
        </text>
      )}
      {labels &&
        ticks.map((t, i) => (
          <text key={i} className={s.reliefAxis} x={t.x} y={height - 4} textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"}>
            {t.t}
          </text>
        ))}
    </svg>
  );
}

/** AI allowance (mock-up `quota()`): dots, "N di M" + what, and when it comes back. */
export function Quota({ left, limit, what, when }: { left: number; limit: number; what: string; when: string }) {
  return (
    <div className={s.quota} role="status">
      <span className={s.qdots} aria-hidden="true">
        {Array.from({ length: limit }, (_, i) => (
          <i key={i} data-used={i >= left || undefined} />
        ))}
      </span>
      <span className={s.qrl}>
        <b className="t-nw">
          {left} di {limit}
        </b>{" "}
        {what}
      </span>
      <span className={s.qwhen}>{when}</span>
    </div>
  );
}

/** One way to start a program (mock-up `.opt`). */
export function OptionLink({ icon, title, ai = false, sub, href, onClick, disabled = false, disabledReason, track }: { icon: IconName; title: string; ai?: boolean; sub: string; href?: string; onClick?: () => void; disabled?: boolean; disabledReason?: string; track: string }) {
  const body = (
    <>
      <span className={s.oi} aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <span className={s.rl}>
        <span>
          {title}
          {ai && <span className={s.aib}>AI</span>}
        </span>
        <small>{sub}</small>
      </span>
      {!disabled && (
        <span className={s.chev} aria-hidden="true">
          <Icon name="chev" size={16} />
        </span>
      )}
    </>
  );
  if (disabled) {
    return (
      <button type="button" className={s.opt} data-track={track} {...dis(true, disabledReason ?? "non_disponibile")}>
        {body}
      </button>
    );
  }
  if (href) {
    return (
      <Link href={href} className={s.opt} data-track={track}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" className={s.opt} data-track={track} onClick={onClick}>
      {body}
    </button>
  );
}

export function Lbl({ children, first = false, id }: { children: ReactNode; first?: boolean; id?: string }) {
  return (
    <h2 id={id} className={first ? `${s.lbl} ${s.lblFirst}` : s.lbl}>
      {children}
    </h2>
  );
}
