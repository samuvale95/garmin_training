"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { ANIM, FRAME_PADDING, FULL_FRAME, SMALL_FRAME, type RunnerKind } from "@/lib/animAtlases.generated";
import { useMotionEnabled, useVisibleMotion } from "@/lib/motion";
import { getSessionAnimation, type SessionAnimationKind } from "@/lib/sessionVisuals";

export { ANIM, type RunnerKind };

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
    if (subscribers.size === 0 && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };
}

function frameTransform(frame: number, columns: number, rows: number, cellWidth: number, cellHeight: number): string {
  const x = (frame % columns + FRAME_PADDING / cellWidth) / columns;
  const y = (Math.floor(frame / columns) + FRAME_PADDING / cellHeight) / rows;
  return `translate3d(${-x * 100}%, ${-y * 100}%, 0)`;
}

export interface RunnerAnimProps {
  kind?: RunnerKind;
  /** CSS width; height follows the sprite's aspect ratio. Default 100%. */
  width?: number | string;
  /** Dashed ground scrolling under the feet for run and walk. */
  ground?: boolean;
  /** Offset shadow copy; painted only on carta (D5). */
  shadow?: boolean;
  /** Small atlas for cards and other compact boxes. */
  compact?: boolean;
  /** Accessible description; decorative by default. */
  label?: string;
  className?: string;
  style?: CSSProperties;
}

export function RunnerAnim(props: RunnerAnimProps) {
  return <Sprite {...props} />;
}

/** Use the same session key in calendar, hero and previews. */
export function SessionAnim({ kind, ...props }: Omit<RunnerAnimProps, "kind"> & { kind: SessionAnimationKind }) {
  return <Sprite {...props} kind={getSessionAnimation(kind).sprite} />;
}

function Sprite({
  kind = "run", width = "100%", ground = true, shadow = false, compact = false, label, className, style,
}: RunnerAnimProps) {
  const { reduced } = useMotionEnabled();
  const root = useRef<HTMLSpanElement>(null);
  const mask = useRef<HTMLElement>(null);
  const shade = useRef<HTMLElement>(null);
  const track = useRef<HTMLElement>(null);
  const elapsed = useRef(0);
  const visible = useVisibleMotion(root, false);
  const playing = visible && !reduced;
  const spec = ANIM[kind];
  const { columns } = spec;
  const hasGround = ground && kind !== "easy" && spec.sp > 0;
  const small = compact || (typeof width === "number" && width <= 108);
  const customFrame = "fullFrame" in spec;
  const [frameWidth, frameHeight] = customFrame
    ? (small ? spec.smallFrame : spec.fullFrame)
    : (small ? SMALL_FRAME : FULL_FRAME);
  const aspectRatio = customFrame ? `${spec.fullFrame[0]} / ${spec.fullFrame[1]}` : undefined;
  const cellWidth = frameWidth + 2 * FRAME_PADDING;
  const cellHeight = frameHeight + 2 * FRAME_PADDING;
  const rows = Math.ceil(spec.n / columns);
  const pose = frameTransform(spec.still, columns, rows, cellWidth, cellHeight);

  useEffect(() => {
    elapsed.current = 0;
    if (mask.current) mask.current.style.transform = pose;
    if (shade.current) shade.current.style.transform = pose;
    if (track.current) track.current.style.transform = "";
  }, [kind, pose, reduced, hasGround, shadow]);

  useEffect(() => {
    if (!playing) return;
    let previous: number | undefined;
    let last = -1;
    const steps = spec.pp ? 2 * spec.n - 2 : spec.n;
    const dpr = window.devicePixelRatio || 1;
    const element = root.current;
    let groundScale = (element?.clientWidth ?? 393) / 393;
    const resize = hasGround && element && typeof ResizeObserver !== "undefined" ? new ResizeObserver(([entry]) => {
      groundScale = entry.contentRect.width / 393;
    }) : null;
    if (element) resize?.observe(element);
    const unsubscribe = subscribe((timestamp) => {
      // The local animation kit pins the current frame with this attribute.
      if (mask.current?.hasAttribute("data-frozen")) {
        previous = undefined;
        return;
      }
      const dt = Math.min(0.05, (timestamp - (previous ?? timestamp)) / 1000);
      previous = timestamp;
      elapsed.current += dt;
      const step = (spec.still + Math.floor(elapsed.current * spec.fps + 1e-6)) % steps;
      const frame = step < spec.n ? step : steps - step;
      if (frame !== last) {
        last = frame;
        const transform = frameTransform(frame, columns, rows, cellWidth, cellHeight);
        if (mask.current) mask.current.style.transform = transform;
        if (shade.current) shade.current.style.transform = transform;
      }
      if (track.current) {
        const offset = (elapsed.current * spec.sp * groundScale) % GROUND_PERIOD;
        track.current.style.transform = `translate3d(${-Math.round(offset * dpr) / dpr}px, 0, 0)`;
      }
    });
    return () => {
      unsubscribe();
      resize?.disconnect();
    };
  }, [playing, spec, columns, rows, cellWidth, cellHeight, hasGround, shadow]);

  const src = visible ? `url(/anim/${spec.asset}${small ? "-s" : ""}.png?v=${spec.version})` : undefined;
  const maskStyle: CSSProperties = {
    maskImage: src,
    WebkitMaskImage: src,
    width: `${columns * cellWidth / frameWidth * 100}%`,
    height: `${rows * cellHeight / frameHeight * 100}%`,
    opacity: visible ? undefined : 0,
    transform: pose,
  };
  return (
    <span ref={root} className={className ? `ui-anim ${className}` : "ui-anim"} data-kind={kind} data-shadow={shadow || undefined}
      style={{ width, aspectRatio, ...style }} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {shadow && <span className="ui-anim-clip ui-anim-sh"><i ref={shade} className="ui-anim-m" style={maskStyle} /></span>}
      <span className="ui-anim-clip"><i ref={mask} className="ui-anim-m" style={maskStyle} /></span>
      {hasGround && <span className="ui-anim-gd"><i ref={track} /></span>}
    </span>
  );
}
