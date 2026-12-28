import assert from "node:assert/strict";
import { test } from "node:test";
import { describeError, describeSyncFailure, isPlanLimitsConfirmation, waitText } from "./errorText";

const api = (status: number, category: string, message: string, extra: object = {}) => ({ name: "ApiError", status, category, message, details: [], ...extra });
const of = (error: unknown) => describeError(error, "Qualcosa non va.");

test("waits are said in the unit a person would use", () => {
  assert.equal(waitText(1), "tra un secondo");
  assert.equal(waitText(45), "tra 45 secondi");
  assert.equal(waitText(90), "tra 2 minuti");
  assert.equal(waitText(7200), "tra 2 ore");
});

test("Garmin and Strava say which connection to renew", () => {
  assert.deepEqual(of(api(409, "auth_failed", "Collega o ricollega Garmin nelle impostazioni")).action, { label: "Ricollega Garmin", href: "/connect-garmin" });
  assert.equal(of(api(401, "auth_failed", "Missing Garmin credentials: set GARMIN_EMAIL")).message, "Garmin va collegato di nuovo.");
  assert.deepEqual(of(api(409, "strava_not_connected", "Collega o ricollega Strava dalle impostazioni per continuare.")), {
    message: "Il collegamento a Strava va rinnovato.",
    action: { label: "Ricollega Strava", href: "/connect-strava" },
  });
  assert.deepEqual(of(api(503, "integration_unavailable", "Il collegamento a Strava non è configurato.")), {
    message: "Il collegamento a Strava non è configurato. Riprova tra poco.",
    action: null,
  });
  assert.equal(of(api(401, "auth_failed", "Token scaduto")).action?.href, "/login");
});

test("a pause is told with its length", () => {
  const paused = of(api(409, "auth_failed", "Attendi prima di riprovare il collegamento a Garmin", { retryAfterSeconds: 300 }));
  assert.equal(paused.message, "Collegamento a Garmin in pausa. Riprova tra 5 minuti.");
  assert.equal(of(api(429, "rate_limited", "Garmin ha chiesto di riprovare più tardi", { retryAfterSeconds: 60 })).message, "Garmin ha chiesto una pausa. Riprova tra un minuto.");
  assert.equal(of(api(429, "rate_limited", "Troppi invii")).message, "Troppe richieste ravvicinate. Riprova tra qualche minuto.");
});

test("sync states have a way out", () => {
  assert.equal(of(api(409, "read_only", "x")).action?.href, "/week");
  assert.equal(of(api(409, "sync_running", "x")).action?.href, "/watch-sync");
  assert.equal(of(api(503, "integration_unavailable", "Calendario Garmin non disponibile")).message, "Calendario Garmin non disponibile. Riprova tra poco.");
  assert.equal(describeSyncFailure("sync_running", "Un invio a Garmin è già in corso").action?.href, "/watch-sync");
  assert.equal(describeSyncFailure("server_error", "Invio Garmin non disponibile").message, "Invio Garmin non disponibile. Riprova tra poco.");
});

test("import limits, validation and availability", () => {
  assert.equal(isPlanLimitsConfirmation(422, "Conferma esplicitamente i limiti della verifica"), true);
  assert.equal(isPlanLimitsConfirmation(422, "Conferma la data"), false);
  assert.match(of(api(413, "validation_failed", "File troppo grande (massimo 2 MB)")).message, /Dividilo in parti più piccole/);
  assert.equal(of(api(422, "validation_failed", "Controlla il file YAML", { details: ["riga 2: data non valida"] })).message, "Controlla il file YAML. riga 2: data non valida.");
  assert.equal(of(api(409, "validation_failed", "Nei prossimi giorni la tua disponibilità non lascia spazio a nuove sedute")).action?.href, "/settings/disponibilita");
  assert.equal(of(api(409, "validation_failed", "La versione è cambiata")).action, null);
});

test("credits, network and the unknown", () => {
  assert.equal(of(api(429, "rate_limited", "Crediti finiti", { code: "quota_finita" })).action?.href, "/profile/crediti");
  assert.equal(of(new TypeError("Non riesco a raggiungere Passo.")).message, "Non riesco a raggiungere Passo.");
  assert.equal(of(new Error("stack interno")).message, "Qualcosa non va.");
  assert.equal(of(null).message, "Qualcosa non va.");
});

test("a move onto a day that has the workout says so, in the server's words", () => {
  const message = "L’allenamento è già in calendario quel giorno. Per lasciarne uno solo, elimina l’altro.";
  assert.deepEqual(describeError({ status: 409, category: "workout_changed", message }, "Non sono riuscito a spostare."), { message, action: null });
});
