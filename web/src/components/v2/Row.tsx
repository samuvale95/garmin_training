import Link from "next/link";
import type { MouseEventHandler, ReactNode } from "react";
import { Card } from "./Card";
import { Icon, type IconName } from "./Icon";

export interface RowProps {
  label: ReactNode;
  /** Secondary line under the label. */
  sub?: ReactNode;
  /** Right-aligned value; may wrap on narrow screens. */
  value?: ReactNode;
  /** Leading 36px icon tile. */
  icon?: IconName;
  /** Custom leading element (e.g. a WorkoutGlyph) instead of `icon`. */
  leading?: ReactNode;
  /** Trailing control (e.g. a Switch). */
  trailing?: ReactNode;
  href?: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Chevron; defaults to on for rows that navigate or open something. */
  chevron?: boolean;
  "data-track"?: string;
  className?: string;
}

/** One line of a list (mock-up `.row`): icon tile, label + sub, value, chevron. */
export function Row({ label, sub, value, icon, leading, trailing, href, onClick, chevron, className, ...track }: RowProps) {
  const interactive = Boolean(href || onClick);
  const showChev = chevron ?? interactive;
  const inner = (
    <>
      {leading ?? (icon && <span className="ui-row-icon"><Icon name={icon} size={20} /></span>)}
      <span className="ui-row-main">
        <span>{label}</span>
        {sub && <span className="ui-row-sub">{sub}</span>}
      </span>
      {value !== undefined && <span className="ui-row-value">{value}</span>}
      {trailing}
      {showChev && (
        <span className="ui-row-chev" aria-hidden="true">
          <Icon name="chev" size={16} />
        </span>
      )}
    </>
  );
  const cls = className ? `ui-row ${className}` : "ui-row";
  if (href) {
    return (
      <Link href={href} className={cls} {...track}>
        {inner}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick} {...track}>
        {inner}
      </button>
    );
  }
  return (
    <div className={cls} {...track}>
      {inner}
    </div>
  );
}

export interface RowGroupProps {
  /** Small uppercase heading above the group. */
  label?: string;
  inset?: boolean;
  children: ReactNode;
}

/** Rows inside one list card (mock-up `card(rows,'list')`). */
export function RowGroup({ label, inset = false, children }: RowGroupProps) {
  return (
    <>
      {label && <h2 className="t-lbl ui-rowgroup-label" style={inset ? { marginLeft: 0, marginRight: 0 } : undefined}>{label}</h2>}
      <Card variant="list" inset={inset}>
        {children}
      </Card>
    </>
  );
}
