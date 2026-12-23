// Partial-send support for the quote form (partial-save rollout, host mail 2026-12-23-036;
// centralmga pattern, proven on fabricatedmetalparts.com 2026-12-23). A partial is the
// visitor's "send what I have so far": the same payload shape as a full submit with the two
// _info fields appended, sensitive keys forcibly blanked (host rule: a FEIN / SSN / driver
// licence / date of birth / bank value is never stored in the browser draft and never in a
// partial; it still goes out with a full submission).
export const STATUS_FIELD = "_info_submission_status";
export const MISSING_FIELD = "_info_missing_fields";
export type SubmissionStatus = "partial" | "complete";
export const PARTIAL_MESSAGE =
  "Sent what you have. Your answers are still here — you can keep filling them in and send again when the form is complete.";

export function statusFields(mode: SubmissionStatus, missingLabels: string[]): Record<string, string> {
  return {
    [STATUS_FIELD]: mode,
    [MISSING_FIELD]: mode === "partial" ? missingLabels.join("; ") : "",
  };
}
