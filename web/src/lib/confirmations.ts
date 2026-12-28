import type { DraftValidation, ReviewIssue } from "./types";

/** The warnings to accept before the calendar changes. A check stored before the server
 * told them apart has only `missing_data`: those are still asked. */
export function confirmationsOf(review: DraftValidation | null | undefined): ReviewIssue[] {
  if (!review) return [];
  return review.confirmations ?? review.missing_data.map((message) => ({ code: "unverifiable", message }));
}

/** Whether «Ho letto, attivo comunque» is shown: replacing has its own confirmation sheet. */
export function ticksNeeded(review: DraftValidation | null | undefined): boolean {
  return confirmationsOf(review).some((item) => item.code !== "replacement");
}
