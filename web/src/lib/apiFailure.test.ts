import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, isDeletedAccount, requireDeletedAccount } from "./apiFailure";
import { describeError } from "./errorText";

const failure = (status: number, code: string) => new ApiError(status, {
  code, message: "Errore", details: [], category: "validation_failed",
});

test("only account_deleted at 410 ends the account session", () => {
  assert.equal(isDeletedAccount(failure(410, "account_deleted")), true);
  assert.equal(isDeletedAccount(failure(410, "other")), false);
  assert.equal(isDeletedAccount(failure(409, "account_deleted")), false);
});

test("deletion requires an explicit positive receipt", () => {
  assert.equal(requireDeletedAccount({ deleted: true }).deleted, true);
  assert.throws(() => requireDeletedAccount({ deleted: false }), (error) =>
    error instanceof ApiError && error.code === "account_deletion_unavailable" && !isDeletedAccount(error));
});

test("busy, unavailable deletion and unavailable identity have distinct retry messages", () => {
  const message = (status: number, code: string) => describeError(failure(status, code), "").message;
  assert.match(message(409, "account_busy"), /operazioni in corso.*Riprova/);
  assert.match(message(503, "account_deletion_unavailable"), /dell’account.*Riprova/);
  assert.match(message(503, "account_identity_unavailable"), /dell’identità.*Riprova/);
  assert.match(message(410, "account_deleted"), /è stato eliminato/);
});
