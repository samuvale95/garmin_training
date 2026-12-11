import type { ButtonHTMLAttributes } from "react";
import { dis } from "@/lib/disabled";

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange" | "disabled" | "children"> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Accessible name when no visible label points at it (aria-labelledby). */
  label?: string;
  disabled?: boolean;
  disabledReason?: string;
}

/** iOS-style toggle (mock-up `.tgl`), role="switch"; 44px hit area via ::before. */
export function Switch({ checked, onChange, label, disabled = false, disabledReason, className, ...rest }: SwitchProps) {
  return (
    <button
      {...rest}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={className ? `ui-switch ${className}` : "ui-switch"}
      {...dis(disabled, disabledReason ?? "non_disponibile")}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
    >
      <i />
    </button>
  );
}
