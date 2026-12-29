import type { ReadingItem } from "./screen";
import s from "./today.module.css";

/** I numeri sopra un grafico. Le colonne e le altezze sono fisse: quando i valori
 * cambiano niente si sposta. */
export function Reading({ items }: { items: readonly ReadingItem[] }) {
  if (items.length === 0) return null;
  return (
    <dl className={s.reading} data-reading="">
      {items.map((item, i) => (
        <div key={i}>
          <dt className="t-lbl">{item.label}</dt>
          <dd className="t-num" data-text={item.text || undefined}>
            {item.value}
            {item.unit && <small> {item.unit}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
