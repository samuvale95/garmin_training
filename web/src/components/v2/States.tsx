import type { ReactNode } from "react";
import { LineArt, type LineArtName } from "./LineArt";

export interface EmptyStateProps {
  art?: LineArtName;
  title: string;
  body?: ReactNode;
  /** One primary action (usually a Button). */
  action?: ReactNode;
}

/** Nothing here yet: a drawing, one sentence, one action (mock-up `vuoto`). */
export function EmptyState({ art = "vuoto", title, body, action }: EmptyStateProps) {
  return (
    <div className="ui-state" data-kind="empty">
      <LineArt name={art} className="ui-state-art" size="min(240px, 64vw)" reveal />
      <h2 className="t-disp">{title}</h2>
      {body && <p>{body}</p>}
      {action && <div className="ui-state-actions">{action}</div>}
    </div>
  );
}

export interface ErrorStateProps {
  art?: LineArtName;
  /** What happened, in the user's terms. */
  title: string;
  /** What is safe and what to do next. */
  body?: ReactNode;
  /** Retry + optional secondary action, already built as Buttons. */
  actions?: ReactNode;
}

/** Something failed: what happened and how to recover (mock-up `errore`). The message is
 * role="alert" so the tracker logs it as `error_shown`. */
export function ErrorState({ art = "errore", title, body, actions }: ErrorStateProps) {
  return (
    <div className="ui-state" data-kind="error">
      <LineArt name={art} className="ui-state-art" size="min(220px, 60vw)" />
      <div role="alert">
        <h2 className="t-disp">{title}</h2>
        {body && <p>{body}</p>}
      </div>
      {actions && <div className="ui-state-actions">{actions}</div>}
    </div>
  );
}
