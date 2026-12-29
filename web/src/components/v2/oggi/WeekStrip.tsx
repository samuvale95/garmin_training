"use client";

import Link from "next/link";
import { useRef, useState, type KeyboardEvent } from "react";
import { Button, Card, Icon } from "@/components/v2";
import { tick } from "@/lib/haptics";
import { useScrub } from "./useScrub";
import type { RowVM } from "./viewModel";
import type { DayMark, WeekDayVM } from "./week";
import s from "./today.module.css";

const MARK_WORD: Record<DayMark, string> = { none: "", planned: "seduta in programma", done: "fatta", missed: "saltata", rest: "riposo" };

/** Sette giorni con una riga di anteprima sopra: di base mostra domani, scorrendo mostra
 * il giorno sotto il dito o il cursore. Un tocco apre il giorno. */
export function WeekStrip({ days, missed }: { days: readonly WeekDayVM[]; missed?: RowVM }) {
  const today = Math.max(0, days.findIndex((d) => d.today));
  // La domenica domani non è nella striscia: l'anteprima resta su oggi, domani ha la sua riga.
  const idle = today + 1 < days.length ? today + 1 : today;
  const [read, setRead] = useState<number | null>(null);
  const links = useRef<(HTMLAnchorElement | null)[]>([]);
  const shown = days[read ?? idle];

  const set = (i: number | null) => {
    if (i != null && i !== read && navigator.userActivation?.hasBeenActive !== false) tick(null);
    setRead(i);
  };
  const scrub = useScrub((fraction) => set(Math.floor(fraction * days.length)), () => set(null));

  const onKeyDown = (e: KeyboardEvent<HTMLAnchorElement>, i: number) => {
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? days.length - 1 : null;
    if (next == null) return;
    e.preventDefault();
    links.current[Math.min(days.length - 1, Math.max(0, next))]?.focus();
  };

  return (
    <Card className={s.week} aria-label="La tua settimana">
      <div className="t-lbl">La tua settimana</div>
      <p className={s.preview} aria-live="polite" data-preview="">
        <span>{shown.when}</span>
        <b>{shown.what}</b>
      </p>
      <div className={s.days} data-days="" {...scrub}>
        {days.map((d, i) => (
          <Link
            key={d.key}
            ref={(el) => {
              links.current[i] = el;
            }}
            href={d.href}
            className={s.day}
            draggable={false}
            tabIndex={i === today ? 0 : -1}
            data-mark={d.mark}
            data-today={d.today || undefined}
            data-read={read === i || undefined}
            aria-current={d.today ? "date" : undefined}
            aria-label={`${d.when}: ${d.what}${MARK_WORD[d.mark] ? ` (${MARK_WORD[d.mark]})` : ""}`}
            data-track="today.week-day"
            onFocus={() => set(i)}
            onBlur={() => set(null)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            <span>{d.letter}</span>
            <b className="t-num">{d.day}</b>
            <i aria-hidden="true">{d.mark === "done" ? <Icon name="check" size={12} /> : d.mark === "missed" ? "!" : d.mark === "rest" ? "–" : null}</i>
          </Link>
        ))}
      </div>
      {missed && (
        <div className={s.missed}>
          <Icon name="sync" size={20} />
          <span>
            <b>
              {missed.label}: {missed.value}
            </b>
            <span>{missed.sub}</span>
          </span>
          <Button variant="secondary" inline href={missed.href!} data-track={missed.track}>
            Spostala
          </Button>
        </div>
      )}
    </Card>
  );
}
