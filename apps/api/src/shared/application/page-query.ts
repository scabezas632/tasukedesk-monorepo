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

/** The `length` values a cursor carries, not checked yet; `undefined` for a text no cursor has. */
function valuesOf(text: string, length: number): readonly unknown[] | undefined {
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return undefined;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    return Array.isArray(parsed) && parsed.length === length ? (parsed as unknown[]) : undefined;
  } catch {
    return undefined;
  }
}

/** `None` for anything that is not a cursor this module made: the use case turns it into an error about the query, naming the field and never the value. */
export function decodeIdCursor(text: string): Option<string> {
  const [id] = valuesOf(text, 1) ?? [];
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

const limitOf = (query: PageQuery): number | undefined => {
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  return Number.isInteger(limit) && limit >= 1 && limit <= MAX_PAGE_SIZE ? limit : undefined;
};

export function pageBounds(query: PageQuery): PageBounds {
  const limit = limitOf(query);
  if (limit === undefined) return { ok: false, field: 'limit' };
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

/**
 * The cursor of a list ordered by a number the domain assigns, newest (highest) first, like the versions of a workflow: the number of the last row of the page. Opaque and
 * unsigned on purpose, for the same reason as the id cursor.
 */
export function encodeNumberCursor(value: number): string {
  return Buffer.from(JSON.stringify([value])).toString('base64url');
}

/** `None` for anything that is not a cursor this function made (an id cursor included): a positive safe integer, alone. */
export function decodeNumberCursor(text: string): Option<number> {
  const [value] = valuesOf(text, 1) ?? [];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? Some(value) : None;
}

/** What a page of a list ordered by a number asks of the store, or the field of the query that is wrong. */
export type NumberPageBounds = { readonly ok: true; readonly limit: number; readonly after: number | undefined } | { readonly ok: false; readonly field: 'limit' | 'cursor' };

export function numberPageBounds(query: PageQuery): NumberPageBounds {
  const limit = limitOf(query);
  if (limit === undefined) return { ok: false, field: 'limit' };
  if (query.cursor === undefined) return { ok: true, limit, after: undefined };
  const after = decodeNumberCursor(query.cursor);
  return after.isNone() ? { ok: false, field: 'cursor' } : { ok: true, limit, after: after.unwrap() };
}

/** The page and where the next begins, as `pageOf` does, for rows that carry their number: the cursor is the number of the last row that is shown. */
export function numberPageOf<T extends { readonly number: number }>(rows: readonly T[], limit: number): { readonly items: readonly T[]; readonly nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last !== undefined ? encodeNumberCursor(last.number) : null };
}

/** Where a row is in a list ordered by an instant, the last one first: the id breaks a tie. */
export interface InstantPlace {
  readonly at: Date;
  readonly id: string;
}

/** The cursor of a list ordered by an instant, for rows whose id is not their order (what somebody did, named by who did it). Opaque and unsigned, as the id cursor. */
export function encodeInstantCursor({ at, id }: InstantPlace): string {
  return Buffer.from(JSON.stringify([at.getTime(), id])).toString('base64url');
}

/** `None` for anything that is not a cursor this function made. */
export function decodeInstantCursor(text: string): Option<InstantPlace> {
  const [time, id] = valuesOf(text, 2) ?? [];
  const canonical = typeof id === 'string' ? canonicalUuid(id) : undefined;
  const at = new Date(typeof time === 'number' ? time : Number.NaN);
  return canonical === undefined || Number.isNaN(at.getTime()) ? None : Some({ at, id: canonical });
}

/** What a page of a list ordered by an instant asks of the store, or the field of the query that is wrong. */
export type InstantPageBounds = { readonly ok: true; readonly limit: number; readonly after: InstantPlace | undefined } | { readonly ok: false; readonly field: 'limit' | 'cursor' };

export function instantPageBounds(query: PageQuery): InstantPageBounds {
  const limit = limitOf(query);
  if (limit === undefined) return { ok: false, field: 'limit' };
  if (query.cursor === undefined) return { ok: true, limit, after: undefined };
  const after = decodeInstantCursor(query.cursor);
  return after.isNone() ? { ok: false, field: 'cursor' } : { ok: true, limit, after: after.unwrap() };
}

/** The page and where the next begins, as `pageOf` does, for rows that carry their instant. */
export function instantPageOf<T extends InstantPlace>(rows: readonly T[], limit: number): { readonly items: readonly T[]; readonly nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last !== undefined ? encodeInstantCursor(last) : null };
}
