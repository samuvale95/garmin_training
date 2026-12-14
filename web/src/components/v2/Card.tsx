import Link from "next/link";
import type { CSSProperties, MouseEventHandler, ReactNode } from "react";

export type CardVariant = "default" | "flat" | "list" | "warn" | "ok";

export interface CardProps {
  variant?: CardVariant;
  /** No horizontal page margin (card inside a padded container). */
  inset?: boolean;
  /** Whole card navigates. */
  href?: string;
  /** Whole card is a button. */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Element for a static card. Default `section`. */
  as?: "section" | "div" | "article";
  "aria-label"?: string;
  "data-track"?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/** The surface every block sits on (mock-up `.card`): radius 26, hairline border, soft
 * double shadow on carta. Never nest cards. */
export function Card({ variant = "default", inset = false, href, onClick, as: As = "section", className, style, children, ...aria }: CardProps) {
  const common = {
    className: className ? `ui-card ${className}` : "ui-card",
    "data-variant": variant === "default" ? undefined : variant,
    "data-inset": inset || undefined,
    style,
    ...aria,
  };
  if (href) {
    return (
      <Link href={href} {...common}>
        {children}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} {...common}>
        {children}
      </button>
    );
  }
  return <As {...common}>{children}</As>;
}
