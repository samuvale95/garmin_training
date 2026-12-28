"use client";

import { actionProps } from "@/lib/signInAgain";
import Link from "next/link";
import { useEffect, useState } from "react";
import { NOTICE_EVENT, type Notice } from "@/lib/notice";

/** App-wide: what the server refused or could not finish is said on whatever screen it
 * happened, with where to go next. */
export function AppNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    let timer = 0;
    const onNotice = (event: Event) => {
      setNotice((event as CustomEvent<Notice>).detail);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setNotice(null), 12_000);
    };
    window.addEventListener(NOTICE_EVENT, onNotice);
    return () => {
      window.removeEventListener(NOTICE_EVENT, onNotice);
      window.clearTimeout(timer);
    };
  }, []);

  if (!notice) return null;
  return (
    <div role="alert" className="app-notice" data-tone={notice.tone}>
      <span>
        {notice.message}
        {notice.action && (
          <>
            {" "}
            <Link href={notice.action.href} data-track="app.notice-action" onClick={(event) => { const { onClick } = actionProps(notice.action!.href); if (onClick) { event.preventDefault(); onClick(); } setNotice(null); }}>
              {notice.action.label}
            </Link>
          </>
        )}
      </span>
      <button type="button" data-track="app.notice-dismiss" onClick={() => setNotice(null)}>
        Ok
      </button>
    </div>
  );
}
