"use client";

import { useSyncExternalStore } from "react";
import { Card, Skeleton } from "..";
import s from "./today.module.css";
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
  const rest = (shape ?? stored) === "rest";
  return (
    <div className={`today-page ${s.grid}`} data-mode={rest ? "rest" : "pre"} aria-hidden="true">
      {!rest && (
        <div className={s.areaReady}>
          <Card className={s.skReady}>
            <Skeleton width={52} height={52} radius={26} />
            <div className={s.readyText}>
              <Line height={17} width="40%" />
              <Line height={20} width="70%" />
              <Line height={18} width="90%" />
            </div>
          </Card>
        </div>
      )}
      <div className={s.areaMain}>
        <Card className={rest ? `${s.hero} ${s.restHero}` : s.hero}>
          <div className={s.top}>
            <div className={s.topText}>
              <Line height={17} width="45%" />
              <Line height={52} width="80%" />
              <Line height={52} width="65%" />
            </div>
            <div className={s.figure} />
          </div>
          {!rest && (
            <>
              <div className={s.skReading}>
                <Line height={50} width="70%" />
                <Line height={50} width="70%" />
                <Line height={50} width="70%" />
              </div>
              <div className={s.skChart}>
                <Skeleton height="100%" radius={12} />
              </div>
              <div className={s.hintRow}>
                <span className={s.skHint}>
                  <Line height={15} width="220px" />
                </span>
              </div>
              <div className={s.foot}>
                <Line height={44} width="180px" />
              </div>
            </>
          )}
        </Card>
      </div>
      <div className={s.areaSide}>
        <Card className={s.week}>
          <Skeleton height={15} width="40%" />
          <div className={s.preview}>
            <Line height={20} width="35%" />
            <Line height={20} width="65%" />
          </div>
          <Skeleton height={64} radius={16} />
        </Card>
      </div>
    </div>
  );
}
