"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { BrandMark } from "@/components/motion/BrandMark";
import { CalendarIcon, ProgramIcon, TargetIcon } from "@/components/Icons";
import { Avatar } from "@/components/Avatar";
import { TabBar } from "@/components/v2/TabBar";
import { isPrimaryRoute } from "@/lib/navigation";

/** The frame every in-app screen sits in (D7). Phones: no top bar (each screen owns its
 * header; Oggi carries the avatar), the 3-tab bar on the tab roots only, details and
 * flows rely on their own back button. From 1024px a sidebar (brand, Oggi · Piano ·
 * Forma, profile at the bottom) replaces the tab bar on every screen, and content sits in
 * one column of at most 720px. */
export function Workspace({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const primary = isPrimaryRoute(pathname);
  const onProfile = pathname === "/profile" || pathname.startsWith("/profile/") || pathname.startsWith("/settings") || pathname === "/shoes";
  return (
    <div className="frame" data-bottombar={primary || undefined}>
      <a href="#contenuto" className="skip-link">Vai al contenuto</a>

      <nav className="sidebar" aria-label="Navigazione principale">
        <Link href="/today" className="sidebar-brand" data-track="sidebar.home">
          <BrandMark height={22} forceStatic />
          <span>Passo</span>
        </Link>
        <TabBar placement="side" />
        <div className="sidebar-foot">
          <Link href="/profile" className="sidebar-profile" aria-current={onProfile ? "page" : undefined} data-track="sidebar.profile">
            <Avatar size={32} />
            <span>Profilo</span>
          </Link>
        </div>
      </nav>

      <div className="frame-body">
        <main id="contenuto" className="frame-main" data-kind={primary ? "primary" : "detail"} tabIndex={-1}>
          {children}
        </main>
      </div>

      {primary && (
        <nav className="bottombar" aria-label="Navigazione principale">
          <TabBar placement="bottom" />
        </nav>
      )}
    </div>
  );
}

const PLAN_SECTIONS = [
  ["/week", "Calendario", CalendarIcon],
  ["/week/programs", "Programmi", ProgramIcon],
  ["/week/goals", "Obiettivi", TargetIcon],
] as const;

/** Calendario · Programmi · Obiettivi: the three stable parts of Piano. */
export function PlanNavigation() {
  const pathname = usePathname();
  return (
    <nav className="subnav" aria-label="Sezioni del piano">
      {PLAN_SECTIONS.map(([href, label, Icon]) => (
        <Link key={href} href={href} aria-current={pathname === href || (href !== "/week" && pathname.startsWith(`${href}/`)) ? "page" : undefined} data-track={`plan-nav.${label.toLowerCase()}`}>
          <Icon size={17} aria-hidden="true" />{label}
        </Link>
      ))}
    </nav>
  );
}

/** A destination's title row: the title always matches the navigation label. */
export function WorkspaceHeading({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-sub">{description}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </header>
  );
}
