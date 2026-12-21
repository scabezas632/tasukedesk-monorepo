import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ClosedPagePosition, EscalationSort, EscalationSortDirection, HelpDeskPagePosition, QueuePosition, SortedPosition } from './ports/escalation-queue.reader.js';

/**
 * The cursors of the queues of escalations (product decision of 2026-10-16): where a page ended in the order of the due key and the id. Opaque and unsigned on
 * purpose, like every cursor of the API: whoever edits one only chooses where to start, never what they may see. Each queue has its own code, so a cursor of
 * another queue, or one made before the due key, is refused instead of being read as something it is not.
 */
const TEAM_QUEUE = 'q';
/** ADR-0129 §6: the closed escalations of a queue come after the open ones (`q`), in the order of when they closed. */
const TEAM_QUEUE_CLOSED = 'qc';
/**
 * The views of «Mis derivaciones» (ADR-0062 §1): `t` for every ticket of the help desk («Todas»), `a` for the assigned ones, `o` for the escalations the
 * agent opened. Each open view has two groups (ADR-0056 §5): `w`aiting for information, or `o`ther; the closed escalations of each view come after the open ones, one list (`c`, ADR-0129 §6). A
 * cursor of one view or state is refused by another.
 */
export type HelpDeskView = 'all' | 'assigned' | 'opened';
const VIEW_CODES: Readonly<Record<HelpDeskView, string>> = { all: 't', assigned: 'a', opened: 'o' };
const WAITING = 'w';
const OTHER = 'o';
const CLOSED = 'c';

const MAX_CURSOR_LENGTH = 200;
const MAX_INSTANT = 8.64e15; // the last instant a date can hold: the due key of a row without a running clock

const encode = (code: string, position: QueuePosition): string => Buffer.from(JSON.stringify([code, position.dueKey.getTime(), position.id])).toString('base64url');

function decode(text: string): Option<{ readonly code: string; readonly position: QueuePosition }> {
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return None;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return None;
  }
  if (!Array.isArray(parsed) || parsed.length !== 3) return None;
  const [code, instant, id] = parsed as unknown[];
  if (typeof code !== 'string' || typeof instant !== 'number' || !Number.isInteger(instant) || instant < 0 || instant > MAX_INSTANT) return None;
  const canonical = typeof id === 'string' ? canonicalUuid(id) : undefined;
  return canonical === undefined ? None : Some({ code, position: { dueKey: new Date(instant), id: canonical } });
}

export const encodeTeamQueueCursor = (position: QueuePosition): string => encode(TEAM_QUEUE, position);

/** `None` for anything that is not a cursor of the queue of a team: the use case turns it into an error about the query. */
export function decodeTeamQueueCursor(text: string): Option<QueuePosition> {
  const decoded = decode(text);
  return decoded.isSome() && decoded.unwrap().code === TEAM_QUEUE ? Some(decoded.unwrap().position) : None;
}

/** ADR-0129 §6: where a page of the CLOSED escalations of a queue ended: the closing instant and the id of its last row. */
export const encodeClosedTeamQueueCursor = (position: ClosedPagePosition): string => encode(TEAM_QUEUE_CLOSED, { dueKey: position.closedAt, id: position.id });

/** `None` for anything that is not a cursor of the closed escalations of the queue of a team. */
export function decodeClosedTeamQueueCursor(text: string): Option<ClosedPagePosition> {
  const decoded = decode(text);
  if (decoded.isNone() || decoded.unwrap().code !== TEAM_QUEUE_CLOSED) return None;
  const { position } = decoded.unwrap();
  return Some({ closedAt: position.dueKey, id: position.id });
}

export const encodeHelpDeskCursor = (view: HelpDeskView, position: HelpDeskPagePosition): string => encode(`${VIEW_CODES[view]}${position.awaiting ? WAITING : OTHER}`, position);

/** `None` for anything that is not a cursor of the open escalations of this view of «Mis derivaciones». */
export function decodeHelpDeskCursor(view: HelpDeskView, text: string): Option<HelpDeskPagePosition> {
  const decoded = decode(text);
  if (decoded.isNone()) return None;
  const { code, position } = decoded.unwrap();
  const [waiting, other] = [`${VIEW_CODES[view]}${WAITING}`, `${VIEW_CODES[view]}${OTHER}`];
  return code === waiting || code === other ? Some({ awaiting: code === waiting, ...position }) : None;
}

/** The closed escalations of a view of «Mis derivaciones» (ADR-0062 §2, ADR-0129 §6): the instant is when the last row closed. */
export const encodeClosedCursor = (view: HelpDeskView, position: ClosedPagePosition): string => encode(`${VIEW_CODES[view]}${CLOSED}`, { dueKey: position.closedAt, id: position.id });

/** `None` for anything that is not a cursor of the closed escalations of this view. */
export function decodeClosedCursor(view: HelpDeskView, text: string): Option<ClosedPagePosition> {
  const decoded = decode(text);
  if (decoded.isNone() || decoded.unwrap().code !== `${VIEW_CODES[view]}${CLOSED}`) return None;
  const { position } = decoded.unwrap();
  return Some({ closedAt: position.dueKey, id: position.id });
}

/** The lists a sorted cursor belongs to (ADR-0161 §9): the queue of a team or product, or a view of «Mis derivaciones». */
export type SortedCursorList = 'queue' | HelpDeskView;
const LIST_LETTERS: Readonly<Record<SortedCursorList, string>> = { queue: 'q', all: 't', assigned: 'a', opened: 'o' };
const SORT_LETTERS: Readonly<Record<EscalationSort, string>> = { priority: 'p', subject: 'j', due: 'd', state: 's', team: 't', assignee: 'a', opened: 'o' };
const codeOf = (list: SortedCursorList, sort: EscalationSort, direction: EscalationSortDirection): string => `s${LIST_LETTERS[list]}${SORT_LETTERS[sort]}${direction === 'asc' ? 'A' : 'D'}`;

/**
 * ADR-0161 §9: where a page of a sorted list ended, as a compact array `[code, noValue, value, group, tie, id]` (the id without dashes): its own code per list, view,
 * sort and direction, so a cursor of another one is refused. Ranks, positions, instants and the id only: NEVER a subject or a name (it travels in the URL). For `subject`
 * only the id is carried (`[code, id]`): the store reads that row again, within the same scope. At most about 100 characters, far under the 200 of the contracts.
 */
export function encodeSortedCursor(list: SortedCursorList, sort: EscalationSort, direction: EscalationSortDirection, position: SortedPosition): string {
  const code = codeOf(list, sort, direction);
  const id = position.id.replaceAll('-', '');
  const keys = sort === 'subject' ? [code, id] : [code, position.noValue ? 1 : 0, position.value, position.group, position.tie, id];
  return Buffer.from(JSON.stringify(keys)).toString('base64url');
}

const isSafeKey = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_INSTANT;
const idOf = (text: unknown): string | undefined => (typeof text === 'string' && /^[0-9a-f]{32}$/.test(text) ? canonicalUuid(`${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`) : undefined);

/** `None` for anything that is not a cursor of this list, view, sort and direction: the use case turns it into a 422 `cursor`. */
export function decodeSortedCursor(list: SortedCursorList, sort: EscalationSort, direction: EscalationSortDirection, text: string): Option<SortedPosition> {
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return None;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return None;
  }
  if (!Array.isArray(parsed) || parsed[0] !== codeOf(list, sort, direction)) return None;
  if (sort === 'subject') {
    const id = parsed.length === 2 ? idOf(parsed[1]) : undefined;
    return id === undefined ? None : Some({ id, noValue: false, value: null, group: 0, tie: 0 });
  }
  if (parsed.length !== 6) return None;
  const [, noValue, value, group, tie, rawId] = parsed as unknown[];
  const id = idOf(rawId);
  if ((noValue !== 0 && noValue !== 1) || (value !== null && !isSafeKey(value)) || !isSafeKey(group) || group < 0 || group > 2 || !isSafeKey(tie) || id === undefined) return None;
  return Some({ id, noValue: noValue === 1, value, group, tie });
}
