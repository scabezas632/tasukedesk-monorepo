import type { AttachmentExpiryTotals } from './attachment-expiry-preview.js';

/**
 * Asked of the products context (ADR-0072 §10, ADR-0087 §5): how many files the products' signatures dropped, and how many bytes, the purge of the signature
 * files would delete with these days at `now`. Their retention always counts from the detachment (assumption A1), so the start mode does not reach them.
 * Products implements it with the count its purge uses; installation never reads the signature files itself.
 */
export interface SignatureFileExpiryPreview {
  countFor(days: number, now: Date): Promise<AttachmentExpiryTotals>;
}
