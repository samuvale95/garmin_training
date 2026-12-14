"use client";

import Link from "next/link";
import { Avatar } from "@/components/Avatar";

/** The avatar top-right on Oggi: links to /profile (D7). `initials` renders a static
 * letter without reading the account (dev kit, tests). */
export function ProfileAvatar({ initials }: { initials?: string }) {
  return (
    <Link href="/profile" className="ui-av" aria-label="Profilo" data-track="header.profile">
      {initials ? <span aria-hidden="true">{initials}</span> : <Avatar size={42} />}
    </Link>
  );
}
