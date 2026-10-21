import type { RetentionStartsFrom } from './retention-settings.js';

/** The values a preview is asked for: not necessarily the saved ones (the administrator sees the count before saving). */
export interface AttachmentExpiryTerms {
  readonly days: number;
  readonly startsFrom: RetentionStartsFrom;
}

export interface AttachmentExpiryTotals {
  readonly count: number;
  readonly bytes: number;
}

/**
 * Asked of the ticketing context (ADR-0072 §10): how many `LINKED` files, and how many bytes, the next run of the expiry would delete with these values at
 * `now`. Ticketing implements it with the same count its expiry uses; installation never reads tickets or attachments itself.
 */
export interface AttachmentExpiryPreview {
  countFor(terms: AttachmentExpiryTerms, now: Date): Promise<AttachmentExpiryTotals>;
}
