/** Every failure the server names, said briefly and with something to do about it.
 *
 * Pure (no React, no fetch): it reads the shape of `ApiError` and of a failed Garmin job,
 * and it is unit tested. */

export interface ErrorAction {
  label: string;
  href: string;
}

export interface ErrorAdvice {
  message: string;
  action: ErrorAction | null;
}

interface Failure {
  name?: string;
  status?: number;
  category?: string | null;
  code?: string;
  message?: string;
  details?: string[];
  retryAfterSeconds?: number | null;
}

/** "tra 45 secondi", "tra 5 minuti", "tra 2 ore". */
export function waitText(seconds: number): string {
  if (seconds < 60) {
    const s = Math.max(1, Math.ceil(seconds));
    return s === 1 ? "tra un secondo" : `tra ${s} secondi`;
  }
  if (seconds < 3600) {
    const m = Math.ceil(seconds / 60);
    return m === 1 ? "tra un minuto" : `tra ${m} minuti`;
  }
  const h = Math.ceil(seconds / 3600);
  return h === 1 ? "tra un’ora" : `tra ${h} ore`;
}

const sentence = (text: string): string => {
  const t = text.trim();
  return !t || /[.!?…:]$/.test(t) ? t : `${t}.`;
};

const advice = (message: string, action: ErrorAction | null = null): ErrorAdvice => ({ message, action });

const RECONNECT_GARMIN: ErrorAction = { label: "Ricollega Garmin", href: "/connect-garmin" };
const CONNECTIONS: ErrorAction = { label: "Vedi i collegamenti", href: "/profile/collegamenti" };

export function isPlanLimitsConfirmation(status: number, message: unknown): boolean {
  return status === 422 && message === "Conferma esplicitamente i limiti della verifica";
}

export function describeError(error: unknown, fallback: string): ErrorAdvice {
  if (!error || typeof error !== "object") return advice(fallback);
  const e = error as Failure;
  const message = e.message ?? "";
  // No answer at all: `apiClient` already words these.
  if (e.name === "TimeoutError" || e.name === "TypeError") return advice(message || fallback);
  if (e.status === undefined && !e.category) return advice(fallback);

  if (e.code === "quota_finita") return advice(sentence(message), { label: "Vedi i crediti", href: "/profile/crediti" });

  if (e.status === 410 && e.code === "account_deleted") return advice("Questo account è stato eliminato.");
  if (e.status === 409 && e.code === "account_busy") return advice("Ci sono operazioni in corso. Riprova tra poco.");
  if (e.status === 503 && e.code === "account_deletion_unavailable") return advice("L’eliminazione dell’account è temporaneamente indisponibile. Riprova tra poco.");
  if (e.status === 503 && e.code === "account_identity_unavailable") return advice("L’eliminazione dell’identità di accesso è temporaneamente indisponibile. Riprova tra poco.");

  const wait = e.retryAfterSeconds && e.retryAfterSeconds > 0 ? waitText(e.retryAfterSeconds) : null;
  const strava = /strava/i.test(message);
  switch (e.category) {
    case "strava_not_connected":
      return advice("Il collegamento a Strava va rinnovato.", { label: "Ricollega Strava", href: "/connect-strava" });
    case "external_workout":
      return advice("Gli allenamenti da confermare sono cambiati. Riprova.");
    case "read_only":
      return advice("L’invio a Garmin è disattivato (sola lettura). Il piano resta salvato in Passo.", { label: "Apri il calendario", href: "/week" });
    case "sync_running":
      return advice("Sto già scrivendo su Garmin. Aspetta la fine, poi riprova.", { label: "Segui l’invio", href: "/watch-sync" });
    case "integration_unavailable":
      return advice(`${sentence(message || "Il servizio non risponde")} Riprova tra poco.`);
    case "rate_limited": {
      const who = strava ? "Strava" : /garmin/i.test(message) ? "Garmin" : null;
      const when = wait ?? "tra qualche minuto";
      return advice(who ? `${who} ha chiesto una pausa. Riprova ${when}.` : `Troppe richieste ravvicinate. Riprova ${when}.`);
    }
    case "auth_failed": {
      // 401 without a provider's name is Passo's own sign-in.
      if (e.status === 401 && !/garmin/i.test(message)) return advice("La sessione è scaduta. Accedi di nuovo.", { label: "Accedi", href: "/login" });
      if (wait) return advice(`Collegamento a Garmin in pausa. Riprova ${wait}.`, CONNECTIONS);
      return advice("Garmin va collegato di nuovo.", RECONNECT_GARMIN);
    }
  }

  if (e.status === 401) return advice("La sessione è scaduta. Accedi di nuovo.", { label: "Accedi", href: "/login" });

  const full = [message, ...(e.details ?? []).slice(0, 3)].filter(Boolean).map(sentence).join(" ") || fallback;
  if (e.status === 413) return advice(`${full} Dividilo in parti più piccole e riprova.`);
  if (e.status === 409 && /disponibilit/i.test(full)) return advice(full, { label: "Modifica la disponibilità", href: "/settings/disponibilita" });
  return advice(full);
}

/** A Garmin write job (or the automatic push) that ended without writing. */
export function describeSyncFailure(category: string | null | undefined, failure: string | null | undefined, retryAfterSeconds?: number | null): ErrorAdvice {
  if (!category || category === "server_error") return advice(`${sentence(failure || "Invio a Garmin non riuscito")} Riprova tra poco.`);
  return describeError({ status: category === "rate_limited" ? 429 : 409, category, message: failure ?? "", retryAfterSeconds }, "Invio a Garmin non riuscito.");
}
