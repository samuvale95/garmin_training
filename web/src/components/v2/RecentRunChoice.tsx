"use client";

import { describeRun, type RecentConflict } from "@/lib/planningProfile";
import { Button } from "./Button";
import s from "./RecentRunChoice.module.css";

/** The recent run was saved elsewhere after the user typed theirs: both are shown, and
 * one is chosen whole. */
export function RecentRunChoice({ conflict, onKeep, track, checking = false }: {
  conflict: RecentConflict;
  onKeep: (keep: "mine" | "theirs") => void;
  track: string;
  checking?: boolean;
}) {
  return (
    <>
      <div role="alert" className={s.question}>
        <p>La corsa recente è stata cambiata altrove. Quale tengo?</p>
        <p>Quella scritta qui: {describeRun(conflict.mine)}.</p>
        <p>Quella salvata: {describeRun(conflict.theirs)}.</p>
      </div>
      <Button type="button" data-track={`${track}.keep-mine`} disabled={checking} disabledReason="in_caricamento" onClick={() => onKeep("mine")}>
        Tieni quella scritta qui
      </Button>
      <Button type="button" variant="ghost" className={s.other} data-track={`${track}.keep-saved`} disabled={checking} disabledReason="in_caricamento" onClick={() => onKeep("theirs")}>
        Tieni quella salvata
      </Button>
    </>
  );
}
