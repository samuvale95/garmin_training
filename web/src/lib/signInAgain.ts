import { expireSession } from "./auth";

/** What an error's way out does. «Accedi» cannot be a plain link: the browser still holds
 * the expired session, and `AuthGate` would bounce straight back. */
export function actionProps(href: string): { href?: string; onClick?: () => void } {
  return href === "/login" ? { onClick: () => void expireSession() } : { href };
}
