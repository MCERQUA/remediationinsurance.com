"use client";
// On-device draft for the quote form (partial-save rollout, host mail 2026-12-23-036 +
// josh-sms mail 2026-12-23-038). Answers are saved on this device as the visitor types,
// restored on their next visit if they choose, expiring after 30 days and cleared after
// a full submit. SENSITIVE KEYS ARE NEVER SAVED (host rule: a FEIN / SSN / driver
// licence / date of birth / bank field must never be stored in the browser draft) —
// the caller passes the site's sensitive keys and they are stripped here.
const KEY = "quote-draft-v1";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export type QuoteDraft = {
  savedAt: number;
  data: Record<string, string>;
};

export function saveQuoteDraft(answers: Record<string, string>, sensitiveKeys: string[] = []): void {
  try {
    const clean: Record<string, string> = {};
    for (const [k, val] of Object.entries(answers)) {
      if (sensitiveKeys.includes(k)) continue; // never persisted, not even as ""
      if (typeof val === "string" && val !== "") clean[k] = val;
    }
    if (Object.keys(clean).length === 0) return; // nothing worth storing
    const d: QuoteDraft = { savedAt: Date.now(), data: clean };
    window.localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // storage can fail (private mode, quota): the draft is best-effort, never blocking
  }
}

/** Returns the draft, or null when absent / older than 30 days / unreadable. */
export function loadQuoteDraft(): QuoteDraft | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as QuoteDraft;
    if (!d || typeof d.savedAt !== "number" || !d.data) return null;
    if (Date.now() - d.savedAt > MAX_AGE_MS) {
      window.localStorage.removeItem(KEY);
      return null;
    }
    return d;
  } catch {
    return null;
  }
}

export function clearQuoteDraft(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // best-effort
  }
}
