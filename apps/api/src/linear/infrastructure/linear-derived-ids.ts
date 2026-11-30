import { createHash } from 'node:crypto';
import type { LinearDerivedIdPurpose } from '../application/apply-linear-issue-state.js';

/**
 * A UUID of version 4 (variant 10) derived from a purpose and a key by SHA-256 (ADR-0124 §6): the id of the note of a refused change, or of the comment
 * answering a person with no agent account, the same on every try of one change. Linear's `CommentCreateInput.id` must be a UUID v4; a ticket's message
 * id a canonical UUID. Ids only go in, never a person's data.
 */
export function linearDerivedIdOf(purpose: LinearDerivedIdPurpose, key: string): string {
  const bytes = createHash('sha256').update(`linear-issue-state:${purpose}:${key}`).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
