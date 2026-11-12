import { createHash, randomBytes } from 'node:crypto';
import { WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';

/** `<content hash>-<write id>`: 32 hex of the SHA-256 of the stored bytes, then 16 hex chosen at random for this one write. */
const STORED_REF = /^[0-9a-f]{32}-[0-9a-f]{16}$/;

/**
 * The reference of a logo written now (ADR-0107 §21): the content hash, so the public URL changes with the content and may be cached forever, plus a short id of
 * the write, so two uploads of the same bytes never share an object and deleting one never removes the other. Safe in a path segment and an object key, and
 * within the kernel's reference pattern.
 */
export function newWidgetLogoRef(bytes: Uint8Array): WidgetLogoRef {
  return WidgetLogoRef(`${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}-${randomBytes(8).toString('hex')}`);
}

/** Whether a reference is one the stores make: anything else never becomes a file name or an object key (it would be a path of somebody's choosing). */
export const isStoredWidgetLogoRef = (ref: string): boolean => STORED_REF.test(ref);
