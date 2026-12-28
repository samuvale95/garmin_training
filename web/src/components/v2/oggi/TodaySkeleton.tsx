"use client";

import { useSyncExternalStore } from "react";
import { Card, Skeleton } from "..";
import s from "./oggi.module.css";
import { currentDayKey } from "@/lib/today";

export type TodayShape = "pre" | "rest";

const KEY = "passo-today-shape";

/** Remember what today looked like, so the next placeholder has the same shape. */
export function rememberTodayShape(date: string, shape: TodayShape) {
  try {
    window.localStorage.setItem(KEY, `${date} ${shape}`);
  } catch {
    /* storage unavailable: the placeholder keeps the default shape */
  }
}

function remembered(): TodayShape {
  try {
    const [date, shape] = (window.localStorage.getItem(KEY) ?? "").split(" ");
    return date === currentDayKey() && shape === "rest" ? "rest" : "pre";
  } catch {
    return "pre";
  }
}

const subscribe = () => () => undefined;

/** A text line of the real card: same line box, a bar inside it. */
function Line({ height, width }: { height: number; width: string }) {
  return (
    <span className={s.skLine} style={{ height }}>
      <Skeleton width={width} height={Math.round(height * 0.62)} radius={6} />
    </span>
  );
}

/** Oggi while loading, built from the same cards and grid as the screen, so it keeps
 * the size of the content at every width. */
export function TodaySkeleton({ shape }: { shape?: TodayShape }) {
  const stored = useSyncExternalStore(subscribe, remembered, () => "pre" as const);
  if ((shape ?? stored) === "rest") {
    return (
      <Card aria-hidden="true">
        <div className={s.rest}>
          <div>
            <div className={s.restTitle}><Line height={48} width="70%" /></div>
            <div className={s.tiny}>
              <Line height={19} width="100%" />
              <Line height={19} width="100%" />
              <Line height={19} width="60%" />
            </div>
          </div>
          <div className={s.restArt}>
            <div className={s.skArt} />
          </div>
        </div>
      </Card>
    );
  }
  return (
    <>
      <Card aria-hidden="true">
        <div className={s.readiness}>
          <Skeleton width={60} height={60} radius={30} />
          <div className={s.readinessText}>
            <Line height={17} width="40%" />
            <Line height={22} width="75%" />
            <Line height={23} width="90%" />
            <div className={s.skNarrow}><Line height={19} width="35%" /></div>
          </div>
        </div>
      </Card>
      <Card aria-hidden="true">
        <div className={s.hero}>
          <div className={s.heroText}>
            <Line height={17} width="45%" />
            <div className={s.heroTitle}>
              <Line height={48} width="80%" />
              <Line height={48} width="65%" />
            </div>
          </div>
          <div className={s.figure}>
            <div className={s.skArt} />
          </div>
        </div>
        <div className={`${s.mt} ${s.skStats}`}>
          <Line height={46} width="70%" />
          <Line height={46} width="55%" />
          <Line height={46} width="65%" />
        </div>
        <div className={`${s.mt} ${s.skChart}`}>
          <Skeleton height="100%" radius={12} />
        </div>
        <div className={s.hint}><Line height={15} width="220px" /></div>
        <div className={s.watch}><Line height={18} width="55%" /></div>
      </Card>
      <div className={s.cta}>
        <Skeleton height={52} radius={18} />
      </div>
    </>
  );
}
