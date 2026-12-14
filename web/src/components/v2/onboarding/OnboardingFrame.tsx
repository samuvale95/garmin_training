"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/v2/Icon";
import s from "./onboarding.module.css";

export interface OnboardingFrameProps {
  /** "Passo 1 di 5"; omit on screens outside the numbered steps. */
  sub?: string;
  /** Where the back arrow goes (an explicit route: it must work after a reload). */
  back?: string;
  onBack?: () => void;
  /** Right slot of the bar ("Salta"). */
  action?: ReactNode;
  /** Drawing above the title (its own box, never under text). */
  art?: ReactNode;
  /** Display title (Barlow, uppercase). */
  title: string;
  lead?: ReactNode;
  children?: ReactNode;
  /** Buttons under the content. */
  foot?: ReactNode;
  /** Pin the buttons to the bottom of the screen (long forms, mock-up `garmin`). */
  footAtBottom?: boolean;
  track: string;
}

/** One onboarding step (mock-up `top('',{sub})` + `.disp` title + `.pad` content + CTA). */
export function OnboardingFrame({ sub, back, onBack, action, art, title, lead, children, foot, footAtBottom = false, track }: OnboardingFrameProps) {
  return (
    <div className={s.screen}>
      <div className={s.top}>
        {onBack ? (
          <button type="button" className="ui-iconbtn" aria-label="Indietro" data-track={`${track}.back`} onClick={onBack}>
            <Icon name="back" />
          </button>
        ) : back ? (
          <Link href={back} className="ui-iconbtn" aria-label="Indietro" data-track={`${track}.back`}>
            <Icon name="back" />
          </Link>
        ) : (
          <span aria-hidden="true" />
        )}
        <div className={`t-lbl ${s.topLabel}`}>{sub}</div>
        <div className={s.topEnd}>{action}</div>
      </div>
      <div className={s.body}>
        {art}
        <h1 className={`t-disp ${s.title}`}>{title}</h1>
        {lead && <p className={s.lead}>{lead}</p>}
        {children}
      </div>
      {foot && <div className={footAtBottom ? `${s.foot} ${s.footBottom}` : s.foot}>{foot}</div>}
    </div>
  );
}

export const stepLabel = (n: number) => `Passo ${n} di 5`;
