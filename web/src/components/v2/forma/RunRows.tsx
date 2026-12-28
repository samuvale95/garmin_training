"use client";

import Link from "next/link";
import { Tag } from "@/components/v2/Tag";
import { WorkoutGlyph } from "@/components/v2/WorkoutGlyph";
import { formatDistance } from "@/lib/format";
import { manualActivityHref } from "@/lib/manualActivity";
import { useDisplayUnits } from "@/lib/settings";
import { shortDay, type RunItem } from "./derive";
import s from "./forma.module.css";

/** Corse rows (mock-up `corse` .dayrow): glyph, title, "Mer 13, 10,8 km", status tag.
 * Data: GET /activities, matched against the plan. */
export function RunRows({ items, from }: { items: RunItem[]; from: string }) {
  const units = useDisplayUnits();
  return (
    <ul className={s.runs}>
      {items.map((item) => {
        const a = item.activity;
        const title = item.session?.title || a.title || "Corsa";
        return (
          <li key={`${a.source}-${a.activity_id}`}>
            <Link className={s.runRow} href={a.source === "manual" ? manualActivityHref(a) : `/forma/corsa/${a.activity_id}`} data-track={`${from}.run`}>
              <WorkoutGlyph kind={item.glyph} />
              <span className={s.runMain}>
                <span className={s.runTitle}>{title}</span>
                <span className={s.runSub}>
                  {shortDay(a.day)}{a.distance_km != null ? `, ${formatDistance(a.distance_km, units)}` : ""}
                </span>
              </span>
              {item.status === "fatta" ? <Tag tone="ok">Fatta</Tag> : <Tag>Fuori piano</Tag>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
