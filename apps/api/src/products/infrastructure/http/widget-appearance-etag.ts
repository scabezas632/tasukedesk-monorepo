import { createHash } from 'node:crypto';
import { canonicalJson } from '../../../shared/kernel/widget-appearance.js';

/**
 * The strong ETag of a public widget appearance (ADR-0107 §18): the SHA-256 of its canonical JSON (keys sorted), quoted. It depends on the body only, so
 * it changes exactly when the answer does: a save of the product or of the organization that changes the resolved appearance, and nothing else.
 */
export function widgetAppearanceEtagOf(body: unknown): string {
  return `"${createHash('sha256').update(canonicalJson(body)).digest('base64url')}"`;
}

const opaqueTagOf = (tag: string): string => tag.trim().replace(/^W\//, '');

/** Whether an `If-None-Match` header names this ETag, by the weak comparison RFC 9110 §13.1.2 requires for it (a `W/` prefix is ignored), or is `*`. */
export function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  if (header.trim() === '*') return true;
  return header.split(',').some((tag) => tag.trim() !== '' && opaqueTagOf(tag) === opaqueTagOf(etag));
}
