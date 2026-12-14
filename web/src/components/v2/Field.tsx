"use client";

import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Icon } from "./Icon";

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  /** Helper text under the input. */
  hint?: ReactNode;
  /** Error message: shown with role="alert", marks the input aria-invalid. */
  error?: string | null;
  /** Unit shown inside the input on the right ("kg", "cm"). */
  unit?: string;
  id?: string;
}

/** Labelled text input (mock-up `.fld`): filled on dark themes, orange focus ring. */
export function Field({ label, hint, error, unit, id, className, ...input }: FieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-err` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className ? `ui-fld ${className}` : "ui-fld"}>
      <label className="ui-fld-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="ui-fld-box" data-unit={unit || undefined}>
        <input {...input} id={inputId} aria-invalid={error ? true : undefined} aria-describedby={describedBy} />
        {unit && (
          <span className="ui-fld-unit" aria-hidden="true">
            {unit}
          </span>
        )}
      </div>
      {error && (
        <span className="ui-fld-error" id={errorId} role="alert">
          <Icon name="alert" size={14} />
          {error}
        </span>
      )}
      {hint && (
        <span className="ui-fld-hint" id={hintId}>
          {hint}
        </span>
      )}
    </div>
  );
}
