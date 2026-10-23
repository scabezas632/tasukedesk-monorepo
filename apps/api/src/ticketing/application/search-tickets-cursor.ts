import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';

/** Marks a cursor of a search, so a cursor of the list (`ticket-cursor.ts`) is never read as one. */
const SEARCH_CURSOR_TAG = 's';
const MAX_CURSOR_LENGTH = 50;

/**
 * ADR-0082 §5: where the next page of a search starts, as an offset into its matches. Opaque to the client and unsigned on purpose, as the list's cursors: whoever
 * edits it only chooses where to start, and what they may see is decided by the query. It never carries the text (personal data, ADR-0082 §7).
 *
 * A search has no keyset: every page runs the search again and skips `offset` matches, so a ticket that starts or stops matching between two pages shifts the
 * pages after it (a match may show twice or be skipped). Accepted: the matches are at most `SEARCH_RESULT_CAP`, ordered by relevance, and a search is short-lived.
 */
export function encodeSearchCursor(offset: number): string {
  return Buffer.from(JSON.stringify([SEARCH_CURSOR_TAG, offset])).toString('base64url');
}

/** The offset of a cursor this module made, from 1 to `cap - 1` (a page never starts at the first match nor at or past the cap); `None` for anything else. */
export function decodeSearchCursor(text: string, cap: number): Option<number> {
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return None;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return None;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2 || parsed[0] !== SEARCH_CURSOR_TAG) return None;
  const offset: unknown = parsed[1];
  return typeof offset === 'number' && Number.isInteger(offset) && offset >= 1 && offset < cap ? Some(offset) : None;
}
