"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { usePrefersReducedMotion } from "@/lib/motion";

export type RunnerKind = "run" | "walk" | "idle";

/** Sprite strips in public/anim (D5): frame count, loop duration (s), ground speed (px/s),
 * still = frame shown under reduced motion, pp = ping-pong (play forward then back).
 * Frames are 393×521, one shared box and ground line. The character is the Omni "prop_4"
 * brush-pen runner (ponytail, cap, tank top, cuffed joggers); run/walk loops come from
 * 24 fps clips, idle is the whole 3 s clip (every 2nd frame) played ping-pong. */
export const ANIM: Record<RunnerKind, { n: number; d: number; sp: number; still: number; pp?: boolean }> = {
  // d = (playback length) × whole 60Hz ticks per frame, so frames hold evenly:
  // run 28 × 2 ticks (30 fps, a touch faster than the 24 fps source) = 0.9333 s;
  // walk 30 × 3 ticks (20 fps) = 1.5 s; idle 70 steps (36 frames, ping-pong) × 5 ticks (12 fps) = 5.8333 s.
  // sp = planted-foot backward travel measured in the frames, in px/s at 393 px frame width
  // (run 26 px/frame × 0.94 × 30 fps; walk 12.5 × 0.94 × 20 fps); idle has no ground.
  run: { n: 28, d: 28 * (2 / 60), sp: 733, still: 5 },
  walk: { n: 30, d: 30 * (3 / 60), sp: 236, still: 7 },
  idle: { n: 36, d: 70 * (5 / 60), sp: 0, still: 0, pp: true },
};

const GROUND_PERIOD = 120;

/* ---- one shared rAF loop for every visible animation ---- */
type Frame = (ts: number) => void;
const subscribers = new Set<Frame>();
let rafId = 0;

function loop(ts: number) {
  subscribers.forEach((f) => f(ts));
  rafId = subscribers.size > 0 && !document.hidden ? requestAnimationFrame(loop) : 0;
}
function ensureRunning() {
  if (!rafId && subscribers.size > 0 && !document.hidden) rafId = requestAnimationFrame(loop);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    } else ensureRunning();
  });
}
function subscribe(f: Frame): () => void {
  subscribers.add(f);
  ensureRunning();
  return () => {
    subscribers.delete(f);
  };
}

export interface RunnerAnimProps {
  kind?: RunnerKind;
  /** CSS width; height follows the 393:521 frame. Default 100%. */
  width?: number | string;
  /** Dashed ground scrolling under the feet (not for `idle`). */
  ground?: boolean;
  /** Offset shadow copy; painted only on carta (D5). */
  shadow?: boolean;
  /** Accessible description; decorative by default. */
  label?: string;
  className?: string;
  style?: CSSProperties;
}

/** The loader character: a sprite strip used as a CSS mask in `currentColor`, its frame
 * stepped by the shared rAF loop only while on screen and the tab is visible. Reduced
 * motion: the kind's `still` frame, ground still. */
export function RunnerAnim({ kind = "run", width = "100%", ground = true, shadow = false, label, className, style }: RunnerAnimProps) {
  const reduced = usePrefersReducedMotion();
  const rootRef = useRef<HTMLSpanElement>(null);
  const maskRefs = useRef<(HTMLElement | null)[]>([]);
  const groundRef = useRef<HTMLElement>(null);
  const spec = ANIM[kind];
  const hasGround = ground && spec.sp > 0;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const setFrame = (f: number) => {
      const pos = `${(f / (spec.n - 1)) * 100}% 0`;
      maskRefs.current.forEach((m) => {
        if (!m) return;
        m.style.maskPosition = pos;
        m.style.setProperty("-webkit-mask-position", pos);
      });
    };
    if (reduced) {
      setFrame(spec.still);
      if (groundRef.current) groundRef.current.style.transform = "";
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    let t0: number | null = null;
    let last = -1;
    const frame: Frame = (ts) => {
      t0 ??= ts;
      const t = Math.round(((ts - t0) / 1000) * 60) / 60; // snap to 60Hz ticks: no uneven frame holds
      const steps = spec.pp ? 2 * spec.n - 2 : spec.n;
      const k = Math.floor(((t % spec.d) / spec.d) * steps + 1e-6);
      const f = k < spec.n ? k : steps - k;
      if (f !== last) {
        last = f;
        setFrame(f);
      }
      if (groundRef.current) groundRef.current.style.transform = `translate3d(${(Math.round(-((t * spec.sp) % GROUND_PERIOD) * dpr) / dpr).toFixed(3)}px,0,0)`;
    };
    let unsubscribe: (() => void) | null = null;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !unsubscribe) unsubscribe = subscribe(frame);
      else if (!entry.isIntersecting && unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    });
    io.observe(root);
    return () => {
      io.disconnect();
      unsubscribe?.();
    };
  }, [reduced, spec]);

  const maskStyle = { ["--strip" as string]: `url(/anim/${kind}.png)`, ["--frames" as string]: `${spec.n * 100}%` } as CSSProperties;
  return (
    <span
      ref={rootRef}
      className={className ? `ui-anim ${className}` : "ui-anim"}
      data-shadow={shadow || undefined}
      style={{ width, ...style }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {shadow && <i className="ui-anim-m ui-anim-sh" style={maskStyle} ref={(el) => { maskRefs.current[0] = el; }} />}
      <i className="ui-anim-m" style={maskStyle} ref={(el) => { maskRefs.current[1] = el; }} />
      {hasGround && (
        <span className="ui-anim-gd">
          <i ref={groundRef} />
        </span>
      )}
    </span>
  );
}
