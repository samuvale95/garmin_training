import type { ErrorAction } from "./errorText";

/** One app-wide line for what happens off screen (a change refused, a copy left on the
 * watch). `components/AppNotice` shows it. */
export const NOTICE_EVENT = "passo:notice";

export interface Notice {
  message: string;
  action: ErrorAction | null;
  tone: "danger" | "warn";
}

export function notify(notice: Notice): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<Notice>(NOTICE_EVENT, { detail: notice }));
}
