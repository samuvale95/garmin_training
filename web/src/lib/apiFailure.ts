import type { ApiErrorBody, ExternalWorkout } from "./types";

export class ApiError extends Error {
  readonly category: ApiErrorBody["category"];
  readonly code?: string;
  readonly details: string[];
  readonly retryAfterSeconds: number | null;
  readonly status: number;
  readonly workouts?: ExternalWorkout[];

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = "ApiError";
    this.status = status;
    this.category = body.category;
    this.code = body.code;
    this.details = body.details ?? [];
    this.retryAfterSeconds = body.retry_after_seconds ?? null;
    this.workouts = body.workouts;
  }
}

export function isDeletedAccount(error: unknown): boolean {
  return error instanceof ApiError && error.status === 410 && error.code === "account_deleted";
}

export function requireDeletedAccount<T extends { deleted: boolean }>(result: T): T {
  if (result.deleted !== true) {
    throw new ApiError(503, {
      category: "validation_failed",
      code: "account_deletion_unavailable",
      message: "Eliminazione temporaneamente indisponibile.",
      details: [],
    });
  }
  return result;
}
