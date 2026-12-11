import Link from "next/link";
import { Tag } from "@/components/v2/Tag";
import { WorkoutGlyph } from "@/components/v2/WorkoutGlyph";
import { km, shortDay, type RunItem } from "./derive";
import s from "./forma.module.css";

/** Corse rows (mock-up `corse` .dayrow): glyph, title, "Mer 13, 10,8 km", status tag.
 * Data: GET /activities, matched against the plan. */
export function RunRows({ items, from }: { items: RunItem[]; from: string }) {
  return (
    <ul className={s.runs}>
      {items.map((item) => {
        const a = item.activity;
        const title = item.session?.title || a.title || "Corsa";
        return (
          <li key={`${a.source}-${a.activity_id}`}>
            <Link className={s.runRow} href={`/forma/corsa/${a.activity_id}`} data-track={`${from}.run`}>
              <WorkoutGlyph kind={item.glyph} />
              <span className={s.runMain}>
                <span className={s.runTitle}>{title}</span>
                <span className={s.runSub}>
                  {shortDay(a.day)}, {km(a.distance_km)} km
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
