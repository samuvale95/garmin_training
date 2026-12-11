"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PRIMARY_NAV, isPrimaryActive } from "@/lib/navigation";
import { markTabMethod } from "@/lib/tracker";
import { Icon } from "./Icon";

/** Oggi · Piano · Forma (D7). `bottom` = phone tab bar (icon over label); `side` = the
 * sidebar list from 1024px. Switching is instant: tabs are a 100+/day action. */
export function TabBar({ placement }: { placement: "bottom" | "side" }) {
  const pathname = usePathname();
  return (
    <ul className={placement === "bottom" ? "ui-tabbar" : "ui-sidenav"}>
      {PRIMARY_NAV.map(({ href, label, icon }) => (
        <li key={href}>
          <Link
            href={href}
            aria-current={isPrimaryActive(pathname, href) ? "page" : undefined}
            data-track={`${placement === "bottom" ? "tabbar" : "sidebar"}.${href.slice(1)}`}
            onClick={() => markTabMethod("tap")}
          >
            <Icon name={icon} size={22} />
            <span>{label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
