"use client";

import { formatDistanceNumber } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { motion, useDragControls } from "framer-motion";
import { Card, Icon, IconButton, ScreenHeader, Skeleton, WorkoutGlyph } from "@/components/v2";
import { useMotionEnabled } from "@/lib/motion";
import { tick, warn as hapticWarn, confirm as hapticConfirm } from "@/lib/haptics";
import { Ring } from "./bits";
import s from "./piano.module.css";

export type DayStatus = "fatta" | "saltata" | "oggi" | "futura" | "passata" | "fuori";

export interface DayItem {
  id: string;
  title: string;
  glyph: string;
  status: DayStatus;
  /** "45′", "16 km", "Fuori piano, 8 km". */
  value: string;
  href: string | null;
  draggable: boolean;
}

export interface WeekDay {
  key: string;
  /** "LUN". */
  weekday: string;
  day: number;
  isToday: boolean;
  items: DayItem[];
}

export interface PianoViewProps {
  /** "Settimana 6 di 12" or the week's context. */
  sub: string;
  range: string;
  kmDone: number;
  kmPlanned: number;
  sessionsDone: number;
  sessionsTotal: number;
  days: WeekDay[] | null;
  /** -1 / +1 after a page, 0 on first paint (no entrance). */
  direction: number;
  pageKey: string;
  onPrev: () => void;
  onNext: () => void;
  /** Present when not on the current week. */
  onToday?: () => void;
  /** Long-press drag: called with the dragged item and the target day. */
  onMove?: (itemId: string, fromKey: string, toKey: string) => void;
  canDrop?: (fromKey: string, toKey: string) => boolean;
  hint?: string | null;
  error?: string | null;
  /** Replaces the week card + list (no plan, no watch). */
  empty?: ReactNode;
  footer?: ReactNode;
}

const STATUS_TEXT: Partial<Record<DayStatus, string>> = { fatta: "Fatta", saltata: "Saltata, puoi recuperarla", oggi: "Oggi" };

export function PianoView(props: PianoViewProps) {
  const { sub, range, kmDone, kmPlanned, sessionsDone, sessionsTotal, days, direction, pageKey, onPrev, onNext, onToday, onMove, canDrop, hint, error, empty, footer } = props;
  const pct = kmPlanned > 0 ? Math.round((kmDone / kmPlanned) * 100) : 0;
  // Totals come in kilometres; they are shown in the chosen unit.
  const units = useDisplayUnits();
  const fmt = (n: number) => formatDistanceNumber(n, units, 0);

  // Drag: each day group registers its element; the carried row's pointer is tested
  // against them (a plain "move to this day" gesture, no reordering within a day).
  const groupRefs = useRef(new Map<string, HTMLElement>());
  const [carried, setCarried] = useState<{ id: string; from: string } | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const hoverRef = useRef<string | null>(null);
  const pointerY = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const carriedRef = useRef(false);

  const keyAt = useCallback((pageX: number, pageY: number) => {
    for (const [key, el] of groupRefs.current) {
      const r = el.getBoundingClientRect();
      if (pageX >= r.left + window.scrollX && pageX <= r.right + window.scrollX && pageY >= r.top + window.scrollY && pageY <= r.bottom + window.scrollY) return key;
    }
    return null;
  }, []);

  const onDragOver = useCallback(
    (pageX: number, pageY: number) => {
      pointerY.current = pageY;
      const key = keyAt(pageX, pageY);
      if (key === hoverRef.current) return;
      hoverRef.current = key;
      setHoverKey(key);
      if (key) tick();
    },
    [keyAt]
  );

  // The carried row must not scroll the page under it; elsewhere scrolling stays native.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => {
      if (carriedRef.current && e.cancelable) e.preventDefault();
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, [days]);

  // ...but a row carried to the screen edge scrolls the page, or far days can't be reached.
  useEffect(() => {
    if (!carried) return;
    let frame = 0;
    const step = () => {
      const y = pointerY.current;
      if (y != null) {
        const vy = y - window.scrollY;
        let d = 0;
        if (vy < 92) d = -13 * (1 - Math.max(0, vy) / 92);
        else if (vy > window.innerHeight - 92) d = 13 * (1 - Math.max(0, window.innerHeight - vy) / 92);
        if (d) window.scrollBy(0, d);
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [carried]);

  function drop(id: string, from: string, pageX: number, pageY: number, el: Element | null) {
    const to = keyAt(pageX, pageY);
    if (!to || to === from || !onMove) return;
    if (canDrop && !canDrop(from, to)) {
      hapticWarn(el);
      return;
    }
    hapticConfirm(el);
    onMove(id, from, to);
  }

  const { reduced } = useMotionEnabled();
  const listClass = !reduced && direction !== 0 ? `${s.weekList} ${s.weekIn}` : s.weekList;

  return (
    <div className={s.screen}>
      <ScreenHeader
        variant="large"
        sub={sub}
        title="Piano"
        action={
          <Link href="/week/programs" className={s.pill} data-track="week.programs">
            Programmi
          </Link>
        }
      />
      {empty ?? (
        <>
          <Card>
            <div className={s.weekNav}>
              <IconButton icon="back" label="Settimana prima" tone="track" size={18} onClick={onPrev} data-track="week.prev" />
              <b aria-live="polite">{range}</b>
              <IconButton icon="chev" label="Settimana dopo" tone="track" size={18} onClick={onNext} data-track="week.next" />
            </div>
            <div className={s.weekCard}>
              <div className={s.weekMain}>
                <div className={s.km}>
                  {fmt(kmDone)} <small>/ {fmt(kmPlanned)} {units}</small>
                </div>
                <div className={s.tiny}>
                  {sessionsDone} di {sessionsTotal} {sessionsTotal === 1 ? "seduta fatta" : "sedute fatte"}
                </div>
              </div>
              <Ring pct={pct} sub={`% ${units}`} label={`${pct}% della distanza della settimana`} />
            </div>
            {onToday && (
              <button type="button" className="ui-btn" data-variant="ghost" onClick={onToday} data-track="week.today">
                Questa settimana
              </button>
            )}
          </Card>

          {error && (
            <p className={s.alert} role="alert">
              {error}
            </p>
          )}

          {days == null ? (
            <Card variant="list" className={s.weekList} aria-label="Caricamento della settimana">
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} className={s.dayRow}>
                  <Skeleton width={34} height={36} />
                  <Skeleton width={46} height={46} radius={15} />
                  <Skeleton height={16} width="50%" />
                </div>
              ))}
            </Card>
          ) : (
            <div ref={listRef}>
              <Card variant="list" key={pageKey} className={listClass} style={{ ["--from-x" as string]: `${direction > 0 ? 16 : -16}px` } as CSSProperties} aria-label={`Settimana ${range}`}>
                <div className={s.days}>
                  {days.map((day) => {
                    const isDrop = !!carried && hoverKey === day.key && carried.from !== day.key && (!canDrop || canDrop(carried.from, day.key));
                    return (
                      <div
                        key={day.key}
                        role="group"
                        aria-label={`${day.weekday} ${day.day}`}
                        aria-current={day.isToday ? "date" : undefined}
                        className={isDrop ? s.dropTarget : undefined}
                        data-today={day.isToday || undefined}
                        ref={(el) => {
                          if (el) groupRefs.current.set(day.key, el);
                          else groupRefs.current.delete(day.key);
                        }}
                      >
                        {day.items.length === 0 ? (
                          <DayRowBody day={day} item={null} first />
                        ) : (
                          day.items.map((item, i) =>
                            item.draggable && onMove ? (
                              <DraggableRow
                                key={item.id}
                                day={day}
                                item={item}
                                first={i === 0}
                                onLift={(on) => {
                                  carriedRef.current = on;
                                  setCarried(on ? { id: item.id, from: day.key } : null);
                                  if (!on) {
                                    hoverRef.current = null;
                                    pointerY.current = null;
                                    setHoverKey(null);
                                  }
                                }}
                                onDragOver={onDragOver}
                                onDrop={(x, y, el) => drop(item.id, day.key, x, y, el)}
                              />
                            ) : (
                              <DayRowBody key={item.id} day={day} item={item} first={i === 0} />
                            )
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>
              <p className={s.hint} aria-live="polite">
                {carried ? "Rilascia sul giorno in cui spostarla." : hint ?? ""}
              </p>
            </div>
          )}
          {footer}
        </>
      )}
    </div>
  );
}

function DayRowBody({ day, item, first }: { day: WeekDay; item: DayItem | null; first: boolean }) {
  const today = day.isToday && first;
  const cls = item ? s.dayRow : `${s.dayRow} ${s.restDay}`;
  const status = item ? [STATUS_TEXT[item.status], item.value].filter(Boolean).join(" · ") : "";
  const inner = (
    <>
      <span className={s.dn} aria-hidden={!first || undefined}>
        {first && (
          <>
            <span>{day.weekday}</span>
            <b>{day.day}</b>
          </>
        )}
      </span>
      <WorkoutGlyph kind={item?.glyph ?? "riposo"} today={today} />
      <span className={s.rl}>
        <span>{item?.title ?? "Riposo"}</span>
        {status && <small className={item?.status === "saltata" ? s.warnText : undefined}>{status}</small>}
      </span>
      <span className={`${s.st} ${item?.status === "fatta" ? s.stDone : item?.status === "saltata" ? s.stMissed : ""}`} aria-hidden="true">
        {item?.href && item.status !== "fatta" && item.status !== "saltata" && <Icon name="chev" size={16} />}
        {item?.status === "fatta" && <Icon name="check" size={18} />}
        {item?.status === "saltata" && <Icon name="sync" size={18} />}
      </span>
    </>
  );
  if (item?.href) {
    return (
      <Link href={item.href} className={cls} data-track={`week.day-${item.status}`} draggable={false} aria-label={`${day.weekday} ${day.day}, ${item.title}${status ? `, ${status}` : ""}`}>
        {inner}
      </Link>
    );
  }
  return <div className={cls}>{inner}</div>;
}

const LONG_PRESS_MS = 320;
const SLOP_PX = 8;

/** A day row that a press-and-hold lifts and carries to another day. A scroll that starts
 * on the row cancels the press (8px slop), the click after a drop is swallowed. */
function DraggableRow({ day, item, first, onLift, onDragOver, onDrop }: { day: WeekDay; item: DayItem; first: boolean; onLift: (on: boolean) => void; onDragOver: (x: number, y: number) => void; onDrop: (x: number, y: number, el: Element | null) => void }) {
  const { reduced } = useMotionEnabled();
  const controls = useDragControls();
  const [phase, setPhase] = useState<"idle" | "pressing" | "dragging">("idle");
  const timer = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const armed = useRef(false);
  const swallow = useRef(false);
  const elRef = useRef<HTMLDivElement | null>(null);

  const clear = useCallback(() => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    origin.current = null;
  }, []);

  const end = useCallback(() => {
    clear();
    if (armed.current) {
      armed.current = false;
      onLift(false);
      window.setTimeout(() => {
        swallow.current = false;
      }, 400);
    }
    setPhase("idle");
  }, [clear, onLift]);

  useEffect(() => {
    if (phase === "idle") return;
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [phase, end]);

  useEffect(() => () => clear(), [clear]);

  const lifted = phase === "dragging";
  return (
    <motion.div
      ref={elRef}
      className={s.dragWrap}
      data-lifted={lifted || undefined}
      drag
      dragControls={controls}
      dragListener={false}
      dragMomentum={false}
      dragSnapToOrigin
      onDrag={(_e, info) => onDragOver(info.point.x, info.point.y)}
      onDragEnd={(_e, info) => {
        onDrop(info.point.x, info.point.y, elRef.current);
        end();
      }}
      animate={reduced ? undefined : { scale: lifted ? 1.03 : phase === "pressing" ? 0.985 : 1 }}
      transition={{ type: "spring", duration: 0.35, bounce: 0.2 }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const native = e.nativeEvent;
        origin.current = { x: e.clientX, y: e.clientY };
        setPhase("pressing");
        timer.current = window.setTimeout(() => {
          timer.current = null;
          armed.current = true;
          swallow.current = true;
          setPhase("dragging");
          onLift(true);
          tick(elRef.current);
          controls.start(native);
        }, LONG_PRESS_MS);
      }}
      onPointerMove={(e) => {
        const o = origin.current;
        if (!o || armed.current) return;
        if (Math.hypot(e.clientX - o.x, e.clientY - o.y) > SLOP_PX) {
          clear();
          setPhase("idle");
        }
      }}
      onContextMenu={(e) => {
        if (phase !== "idle") e.preventDefault();
      }}
      onClickCapture={(e) => {
        if (!swallow.current) return;
        swallow.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <DayRowBody day={day} item={item} first={first} />
    </motion.div>
  );
}
