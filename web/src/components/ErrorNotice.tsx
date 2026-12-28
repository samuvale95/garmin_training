"use client";

import Link from "next/link";
import { expireSession } from "@/lib/auth";
import type { ErrorAdvice } from "@/lib/errorText";

/** An error where it happened: the short reason and, when there is one, the way out. */
export function ErrorNotice({ advice, className = "ux-error" }: { advice: ErrorAdvice | string | null | undefined; className?: string }) {
  if (!advice) return null;
  const { message, action } = typeof advice === "string" ? { message: advice, action: null } : advice;
  return (
    <p className={className} role="alert">
      {message}
      {action && (
        <>
          {" "}
          {action.href === "/login" ? (
            // A plain link would bounce back: the browser still holds the expired session.
            <button type="button" className="error-action" data-track="error.action" onClick={() => void expireSession()}>
              {action.label}
            </button>
          ) : (
            <Link className="error-action" href={action.href} data-track="error.action">
              {action.label}
            </Link>
          )}
        </>
      )}
    </p>
  );
}
