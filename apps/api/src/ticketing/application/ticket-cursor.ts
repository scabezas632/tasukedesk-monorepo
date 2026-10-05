import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';

/**
 * Where a page of the ticket list ended: the instant of creation and the id of its last ticket. Both never change, so a ticket that is
 * assigned or answered between two pages does not move the pages (keyset pagination on `(createdAt, id)`, newest first). The cursor is
 * opaque to the client and unsigned on purpose: whoever edits it only chooses where to start, and what they may see is decided by the
 * query, never by the cursor.
 */
export interface TicketCursor {
  readonly createdAt: Date;
  readonly id: string;
}

const MAX_CURSOR_LENGTH = 200;
const MAX_INSTANT = 8.64e15; // the last instant a Date can hold

export function encodeTicketCursor(cursor: TicketCursor): string {
  return Buffer.from(JSON.stringify([cursor.createdAt.getTime(), cursor.id])).toString('base64url');
}

/** `None` for anything that is not a cursor this module made: the use case turns it into a problem about the query. */
export function decodeTicketCursor(text: string): Option<TicketCursor> {
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return None;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return None;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return None;
  const [instant, id] = parsed as [unknown, unknown];
  if (typeof instant !== 'number' || !Number.isInteger(instant) || instant < 0 || instant > MAX_INSTANT) return None;
  const canonical = typeof id === 'string' ? canonicalUuid(id) : undefined;
  return canonical === undefined ? None : Some({ createdAt: new Date(instant), id: canonical });
}
