import Link from "next/link";
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from "react";
import { dis } from "@/lib/disabled";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "ghost";

interface CommonProps {
  variant?: ButtonVariant;
  /** Leading icon. */
  icon?: IconName;
  /** Waiting on a request: stays tappable for the log (`dis(…, "in_caricamento")`), shows a light sweep. */
  busy?: boolean;
  /** Label while busy, e.g. "Salvo…". Defaults to the normal label. */
  busyLabel?: ReactNode;
  /** Blocked: aria-disabled, never the native attribute (web/AGENTS.md). */
  disabled?: boolean;
  /** Why it is blocked, recorded by the tracker. */
  disabledReason?: string;
  /** Size to content instead of full width. */
  inline?: boolean;
  children: ReactNode;
}

export type ButtonProps = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled" | "children"> & { href?: undefined };

export type ButtonLinkProps = CommonProps & { href: string; onClick?: (e: MouseEvent<HTMLAnchorElement>) => void; className?: string; "data-track"?: string };

function Content({ icon, busy, busyLabel, children }: Pick<CommonProps, "icon" | "busy" | "busyLabel" | "children">) {
  return (
    <>
      {icon && !busy && <Icon name={icon} size={20} />}
      <span>{busy && busyLabel ? busyLabel : children}</span>
    </>
  );
}

/** Primary / secondary / ghost button (mock-up `.btn`). Pass `href` for a navigation link. */
export function Button(props: ButtonProps | ButtonLinkProps) {
  const { variant = "primary", icon, busy = false, busyLabel, disabled = false, disabledReason, inline = false, children, className, ...rest } = props;
  const blocked = busy || disabled;
  const cls = className ? `ui-btn ${className}` : "ui-btn";
  const state = busy ? dis(true, "in_caricamento") : dis(disabled, disabledReason ?? "non_disponibile");

  if (props.href !== undefined) {
    const { href, onClick, ...linkRest } = rest as Omit<ButtonLinkProps, keyof CommonProps | "className">;
    return (
      <Link
        {...linkRest}
        href={href}
        className={cls}
        data-variant={variant}
        data-inline={inline || undefined}
        aria-busy={busy || undefined}
        {...state}
        onClick={(e) => {
          if (blocked) {
            e.preventDefault();
            return;
          }
          onClick?.(e);
        }}
      >
        <Content icon={icon} busy={busy} busyLabel={busyLabel}>
          {children}
        </Content>
      </Link>
    );
  }

  const { onClick, type = "button", ...buttonRest } = rest as Omit<ButtonProps, keyof CommonProps | "className">;
  return (
    <button
      {...buttonRest}
      type={type}
      className={cls}
      data-variant={variant}
      data-inline={inline || undefined}
      aria-busy={busy || undefined}
      {...state}
      onClick={(e) => {
        if (blocked) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    >
      <Content icon={icon} busy={busy} busyLabel={busyLabel}>
        {children}
      </Content>
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled" | "children"> {
  icon: IconName;
  /** Required accessible name. */
  label: string;
  /** Filled round tile (sheet close, week arrows) instead of a bare icon. */
  tone?: "bare" | "track";
  size?: number;
  disabled?: boolean;
  disabledReason?: string;
}

/** 44px round icon-only button (mock-up `.ib`). */
export function IconButton({ icon, label, tone = "bare", size = 22, disabled = false, disabledReason, className, onClick, type = "button", ...rest }: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={className ? `ui-iconbtn ${className}` : "ui-iconbtn"}
      data-tone={tone}
      aria-label={label}
      {...dis(disabled, disabledReason ?? "non_disponibile")}
      onClick={(e) => {
        if (disabled) return;
        onClick?.(e);
      }}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}
