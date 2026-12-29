"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PRIMARY_NAV, isPrimaryActive } from "@/lib/navigation";
import { markTabMethod } from "@/lib/tracker";
import { Icon } from "./Icon";

/** Oggi · Piano · Forma (D7). `bottom` = phone tab bar (icon over label); `top` = the
 * bar from 1024px. Switching is instant: tabs are a 100+/day action. */
export function TabBar({ placement }: { placement: "bottom" | "top" }) {
  const pathname = usePathname();
  return (
    <ul className={placement === "bottom" ? "ui-tabbar" : "ui-topnav"}>
      {PRIMARY_NAV.map(({ href, label, icon }) => (
        <li key={href}>
          <Link
            href={href}
            aria-current={isPrimaryActive(pathname, href) ? "page" : undefined}
            data-track={`${placement === "bottom" ? "tabbar" : "topnav"}.${href.slice(1)}`}
            onClick={() => markTabMethod("tap")}
          >
            <Icon name={icon} size={placement === "bottom" ? 22 : 20} />
            <span>{label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
