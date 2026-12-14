"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Icon } from "./Icon";

interface BarProps {
  variant?: "bar";
  /** Screen title, centred (mock-up `top()`). May be empty for art-led screens. */
  title: string;
  /** Small uppercase context above the title ("Bozza", "Passo 3 di 5"). */
  sub?: string;
  /** Back: true = history back, a string = that route, false = no back button. */
  back?: boolean | string;
  onBack?: () => void;
  /** Right slot (one 44px control). */
  action?: ReactNode;
}

interface LargeProps {
  variant: "large";
  /** Display title (string → Barlow uppercase) or custom node (greeting with serif). */
  title: ReactNode;
  /** Context line above the title: date, week number. Carries information, never decoration. */
  sub?: string;
  /** Right slot: avatar, Programmi chip. */
  action?: ReactNode;
}

export type ScreenHeaderProps = BarProps | LargeProps;

/** Screen header: `bar` = back + centred title + action (detail screens); `large` =
 * left-aligned display title with an optional context line (tab roots). */
export function ScreenHeader(props: ScreenHeaderProps) {
  const router = useRouter();
  if (props.variant === "large") {
    const { title, sub, action } = props;
    return (
      <header className="ui-hd">
        <div>
          {sub && <div className="t-lbl">{sub}</div>}
          {typeof title === "string" ? <h1 className="t-disp">{title}</h1> : <h1 className="ui-hd-greet">{title}</h1>}
        </div>
        {action}
      </header>
    );
  }
  const { title, sub, back = true, onBack, action } = props;
  const backButton =
    back === false ? (
      <span aria-hidden="true" />
    ) : typeof back === "string" && !onBack ? (
      <Link href={back} className="ui-iconbtn" aria-label="Indietro" data-track="header.back">
        <Icon name="back" />
      </Link>
    ) : (
      <button type="button" className="ui-iconbtn" aria-label="Indietro" data-track="header.back" onClick={() => (onBack ? onBack() : router.back())}>
        <Icon name="back" />
      </button>
    );
  return (
    <header className="ui-top">
      {backButton}
      <div className="ui-top-title">
        {sub && <div className="t-lbl">{sub}</div>}
        <h1>{title}</h1>
      </div>
      <div className="ui-top-end">{action}</div>
    </header>
  );
}
