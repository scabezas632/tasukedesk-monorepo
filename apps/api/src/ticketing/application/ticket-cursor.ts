import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { PRIORITY_RANK } from '../domain/ticket-vocabulary.js';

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

/** The orders of the agents' list. `triage` orders by the SLA too (ADR-0058 §4); `due` by the SLA alone, the nearest due instant first (ADR-0074 §1). */
export type TicketSort = 'newest' | 'oldest' | 'priority' | 'triage' | 'due';
export const TICKET_SORTS: readonly TicketSort[] = Object.freeze(['newest', 'oldest', 'priority', 'triage', 'due']);
export const isTicketSort = (value: string): value is TicketSort => (TICKET_SORTS as readonly string[]).includes(value);

/**
 * Where a page of the agents' list ended, for the sort it was asked in. `newest` and `oldest` are keysets on `(createdAt, id)` (in opposite directions), `priority` on
 * `(priorityRank, createdAt, id)` (the rank ascending, the rest newest first) and `triage` on `(priorityRank, slaDueKey, lastMessageAt, id)` (all ascending: the nearest due instant of a
 * running SLA clock first, ADR-0058 §4, then the ticket that has waited longest) and `due` on `(slaDueKey, id)` (both ascending, ADR-0074 §1). The cursor carries its sort, so one from another sort
 * is refused instead of being read as something it is not. Unsigned on purpose, as `TicketCursor`: it only chooses where to start.
 */
export interface ListCursor {
  readonly sort: TicketSort;
  /** The instant the sort orders by: the creation of the last ticket of the page, or, for `triage`, its last activity. */
  readonly createdAt: Date;
  readonly id: string;
  /** Only for `priority` and `triage`: the rank (`PRIORITY_RANK`) of its last ticket. */
  readonly priorityRank?: number;
  /** Only for `triage` and `due`: the due key of its last ticket (`slaDueKeyOf`: the nearest due instant of a running clock, or `NO_SLA_DUE`). */
  readonly slaDueKey?: Date;
}

const SORT_CODE: Readonly<Record<TicketSort, string>> = { newest: 'n', oldest: 'o', priority: 'p', triage: 't', due: 'd' };
const HAS_RANK: readonly TicketSort[] = ['priority', 'triage'];
const MAX_RANK = Math.max(...Object.values(PRIORITY_RANK));

export function encodeListCursor(cursor: ListCursor): string {
  const keys: unknown[] = [SORT_CODE[cursor.sort], cursor.createdAt.getTime(), cursor.id];
  if (HAS_RANK.includes(cursor.sort)) keys.push(cursor.priorityRank);
  if (cursor.sort === 'triage' || cursor.sort === 'due') keys.push(cursor.slaDueKey?.getTime());
  return Buffer.from(JSON.stringify(keys)).toString('base64url');
}

/** `None` for anything that is not a cursor this module made. The pair of the plain list (`TicketCursor`) reads as a cursor of the `newest` sort. */
export function decodeListCursor(text: string): Option<ListCursor> {
  const plain = decodeTicketCursor(text);
  if (plain.isSome()) return Some({ sort: 'newest', ...plain.unwrap() });
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return None;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return None;
  }
  if (!Array.isArray(parsed)) return None;
  const [code, instant, id, rank, ...rest] = parsed as unknown[];
  const sort = (Object.keys(SORT_CODE) as TicketSort[]).find((candidate) => SORT_CODE[candidate] === code);
  // ADR-0058 §4: a triage cursor ends with the due key of its last ticket; a cursor of before it has none and has no place in the order any more.
  const [due, ...extra] = sort === 'triage' ? rest : [undefined, ...rest];
  if (sort === undefined || extra.length > 0) return None;
  if (typeof instant !== 'number' || !Number.isInteger(instant) || instant < 0 || instant > MAX_INSTANT) return None;
  const canonical = typeof id === 'string' ? canonicalUuid(id) : undefined;
  if (canonical === undefined) return None;
  // ADR-0074 §1: a `due` cursor has no rank; its fourth key is the due key of its last ticket.
  if (sort === 'due') return typeof rank === 'number' && Number.isInteger(rank) && rank >= 0 && rank <= MAX_INSTANT ? Some({ sort, createdAt: new Date(instant), id: canonical, slaDueKey: new Date(rank) }) : None;
  if (!HAS_RANK.includes(sort)) return rank === undefined ? Some({ sort, createdAt: new Date(instant), id: canonical }) : None;
  if (typeof rank !== 'number' || !Number.isInteger(rank) || rank < 0 || rank > MAX_RANK) return None;
  if (sort !== 'triage') return Some({ sort, createdAt: new Date(instant), id: canonical, priorityRank: rank });
  if (typeof due !== 'number' || !Number.isInteger(due) || due < 0 || due > MAX_INSTANT) return None;
  return Some({ sort, createdAt: new Date(instant), id: canonical, priorityRank: rank, slaDueKey: new Date(due) });
}

/** ADR-0161 §9: the orders of a column of the inbox that are new: each puts the tickets without a value last, in both directions. */
export type ColumnSort = 'subject' | 'status' | 'assignee' | 'lastMessage' | 'customField';
export const COLUMN_SORTS: readonly ColumnSort[] = Object.freeze(['subject', 'status', 'assignee', 'lastMessage', 'customField']);
export const isColumnSort = (value: string): value is ColumnSort => (COLUMN_SORTS as readonly string[]).includes(value);

/** ADR-0161 §9: `asc` is the first click on a column. */
export type SortDirection = 'asc' | 'desc';
export const isSortDirection = (value: string): value is SortDirection => value === 'asc' || value === 'desc';

/** The orders a `direction` can be given to: the new ones, and `priority` and `due` (which without it are what they were). */
export type ColumnOrderSort = ColumnSort | 'priority' | 'due';
export const isColumnOrderSort = (value: string): value is ColumnOrderSort => isColumnSort(value) || value === 'priority' || value === 'due';

/**
 * ADR-0161 §9: where a page of an order by a column ended. Only the order, its direction (and the field of `customField`) and the id of the last row: the position of
 * that row in the order (its subject, its name, its value) is read again from the row, within the scope of the agent who asks, so the cursor never carries a subject, a
 * name or a field value (it travels in the URL) and cannot be used to learn one. Unsigned, as the others: whoever edits it only chooses where to start.
 */
export interface ColumnCursor {
  readonly sort: ColumnOrderSort;
  readonly direction: SortDirection;
  /** Only `customField`: the field it orders by. */
  readonly fieldId?: string;
  readonly id: string;
}

const COLUMN_CODE = 'c';

export function encodeColumnCursor(cursor: ColumnCursor): string {
  return Buffer.from(JSON.stringify([COLUMN_CODE, cursor.sort, cursor.direction, cursor.fieldId ?? null, cursor.id])).toString('base64url');
}

/** `None` for anything that is not a cursor of a column this module made. */
export function decodeColumnCursor(text: string): Option<ColumnCursor> {
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return None;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return None;
  }
  if (!Array.isArray(parsed) || parsed.length !== 5 || parsed[0] !== COLUMN_CODE) return None;
  const [, sort, direction, field, id] = parsed as [unknown, unknown, unknown, unknown, unknown];
  if (typeof sort !== 'string' || !isColumnOrderSort(sort) || typeof direction !== 'string' || !isSortDirection(direction)) return None;
  const canonicalId = typeof id === 'string' ? canonicalUuid(id) : undefined;
  if (canonicalId === undefined) return None;
  if (sort !== 'customField') return field === null ? Some({ sort, direction, id: canonicalId }) : None;
  const fieldId = typeof field === 'string' ? canonicalUuid(field) : undefined;
  return fieldId === undefined ? None : Some({ sort, direction, fieldId, id: canonicalId });
}
