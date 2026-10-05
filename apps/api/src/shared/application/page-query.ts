import { None, Some } from '../kernel/result.js';
import type { Option } from '../kernel/result.js';
import { canonicalUuid } from '../kernel/uuid.js';

/** Rows per page when the caller does not say: the same for every list of the API (docs/07 "Rendimiento de consultas"). */
export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
const MAX_CURSOR_LENGTH = 200;

/**
 * The cursor of a list whose order is the id of its rows (UUIDv7: the order of creation, which no write changes), newest first: the id of the last row of the page.
 * Opaque to the client and unsigned on purpose, like the one of the ticket lists: whoever edits it only chooses where to start, and what they may see is decided by
 * the query and never by the cursor.
 */
export function encodeIdCursor(id: string): string {
  return Buffer.from(JSON.stringify([id])).toString('base64url');
}

/** `None` for anything that is not a cursor this module made: the use case turns it into an error about the query, naming the field and never the value. */
export function decodeIdCursor(text: string): Option<string> {
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return None;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return None;
  }
  if (!Array.isArray(parsed) || parsed.length !== 1) return None;
  const [id] = parsed as [unknown];
  const canonical = typeof id === 'string' ? canonicalUuid(id) : undefined;
  return canonical === undefined ? None : Some(canonical);
}

export interface PageQuery {
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number | undefined;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string | undefined;
}

/** What a page asks of the store, or the field of the query that is wrong (the context turns it into its own error). */
export type PageBounds = { readonly ok: true; readonly limit: number; readonly after: string | undefined } | { readonly ok: false; readonly field: 'limit' | 'cursor' };

export function pageBounds(query: PageQuery): PageBounds {
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) return { ok: false, field: 'limit' };
  if (query.cursor === undefined) return { ok: true, limit, after: undefined };
  const after = decodeIdCursor(query.cursor);
  return after.isNone() ? { ok: false, field: 'cursor' } : { ok: true, limit, after: after.unwrap() };
}

/**
 * The page and where the next begins. The store is asked for `limit + 1` rows, newest first, so that one more row means there is a next page without counting
 * the whole list; the cursor is the id of the last row that is shown.
 */
export function pageOf<T extends { readonly id: string }>(rows: readonly T[], limit: number): { readonly items: readonly T[]; readonly nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last !== undefined ? encodeIdCursor(last.id) : null };
}
