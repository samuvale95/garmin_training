import type { ButtonHTMLAttributes, ReactNode } from "react";
import { dis } from "@/lib/disabled";

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> {
  selected?: boolean;
  /** Small trailing badge, e.g. "AI". */
  badge?: string;
  disabled?: boolean;
  disabledReason?: string;
  children: ReactNode;
}

/** Pill toggle button (mock-up `.chip`): selected = filled with the text colour. */
export function Chip({ selected = false, badge, disabled = false, disabledReason, className, children, onClick, type = "button", ...rest }: ChipProps) {
  return (
    <button
      {...rest}
      type={type}
      className={className ? `ui-chip ${className}` : "ui-chip"}
      aria-pressed={selected}
      {...dis(disabled, disabledReason ?? "non_disponibile")}
      onClick={(e) => {
        if (disabled) return;
        onClick?.(e);
      }}
    >
      {children}
      {badge && <span className="ui-chip-badge">{badge}</span>}
    </button>
  );
}

export interface ChipOption<V extends string = string> {
  value: V;
  label: ReactNode;
  badge?: string;
  disabled?: boolean;
}

interface ChipGroupBase<V extends string> {
  /** Accessible group name (the visible question usually sits above it). */
  label: string;
  options: readonly ChipOption<V>[];
  /** Chips share the row equally (mock-up `.chips.c3`). */
  equal?: boolean;
  /** Prefix for each chip's data-track (`${track}.${value}`). */
  track?: string;
  className?: string;
}

export type ChipGroupProps<V extends string = string> = ChipGroupBase<V> &
  ({ multiple?: false; value: V | null; onChange: (value: V) => void } | { multiple: true; value: readonly V[]; onChange: (value: V[]) => void });

/** Single- or multi-select set of chips. */
export function ChipGroup<V extends string = string>(props: ChipGroupProps<V>) {
  const { label, options, equal = false, track, className } = props;
  const isOn = (v: V) => (props.multiple ? props.value.includes(v) : props.value === v);
  const toggle = (v: V) => {
    if (props.multiple) {
      props.onChange(props.value.includes(v) ? props.value.filter((x) => x !== v) : [...props.value, v]);
    } else {
      props.onChange(v);
    }
  };
  return (
    <div role="group" aria-label={label} className={className ? `ui-chips ${className}` : "ui-chips"} data-equal={equal || undefined}>
      {options.map((o) => (
        <Chip key={o.value} selected={isOn(o.value)} badge={o.badge} disabled={o.disabled} onClick={() => toggle(o.value)} data-track={track ? `${track}.${o.value}` : undefined}>
          {o.label}
        </Chip>
      ))}
    </div>
  );
}
