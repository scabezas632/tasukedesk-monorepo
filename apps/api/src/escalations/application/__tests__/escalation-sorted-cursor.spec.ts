import { listEscalationsQuerySchema, listMyEscalationsQuerySchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { decodeSortedCursor, encodeSortedCursor } from '../escalation-queue-cursor.js';
import type { SortedCursorList } from '../escalation-queue-cursor.js';
import { ESCALATION_SORTS } from '../ports/escalation-queue.reader.js';
import type { SortedPosition } from '../ports/escalation-queue.reader.js';

const ID = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const LISTS: readonly SortedCursorList[] = ['queue', 'all', 'assigned', 'opened'];
/** The widest values a position holds: the latest instant a date can hold, in both signs, and a rank or position far past any real one. */
const WIDEST: SortedPosition = { id: ID, noValue: false, value: 8.64e15, group: 2, tie: -8.64e15 };

// ADR-0161 §9: a cursor travels in the URL and the contracts bound it (`pageCursorSchema`, 200 characters, the same bound as the panel's BFF).
describe('the cursors of the sorted lists of escalations (ADR-0161 §9)', () => {
  it.each(LISTS.flatMap((list) => ESCALATION_SORTS.flatMap((sort) => (['asc', 'desc'] as const).map((direction) => [list, sort, direction] as const))))(
    'fits the bound of every cursor, and reads back, for %s %s %s',
    (list, sort, direction) => {
      const text = encodeSortedCursor(list, sort, direction, WIDEST);
      // the bound of the contracts (and of the panel's BFF), as the two list queries apply it to `cursor`
      expect(listEscalationsQuerySchema.safeParse({ productId: ID, cursor: text }).success).toBe(true);
      expect(listMyEscalationsQuerySchema.safeParse({ cursor: text }).success).toBe(true);
      expect(text.length).toBeLessThanOrEqual(120); // well under the bound
      const read = decodeSortedCursor(list, sort, direction, text).unwrap();
      expect(read.id).toBe(ID);
      if (sort !== 'subject') expect(read).toEqual(WIDEST);
    },
  );

  it('carries only the id for a subject, never the text', () => {
    const text = encodeSortedCursor('queue', 'subject', 'asc', { ...WIDEST, value: 5 });
    expect(Buffer.from(text, 'base64url').toString('utf8')).not.toMatch(/[A-Za-z]{8}/); // no word but the code
    expect(decodeSortedCursor('queue', 'subject', 'asc', text).unwrap().id).toBe(ID);
  });

  it('keeps the position of a row without a value', () => {
    const position: SortedPosition = { id: ID, noValue: true, value: null, group: 1, tie: 3 };
    expect(decodeSortedCursor('all', 'assignee', 'desc', encodeSortedCursor('all', 'assignee', 'desc', position)).unwrap()).toEqual(position);
  });

  it('refuses a cursor of another list, view, sort or direction, and one that is none', () => {
    const text = encodeSortedCursor('queue', 'due', 'asc', WIDEST);
    expect(decodeSortedCursor('all', 'due', 'asc', text).isNone()).toBe(true);
    expect(decodeSortedCursor('queue', 'priority', 'asc', text).isNone()).toBe(true);
    expect(decodeSortedCursor('queue', 'due', 'desc', text).isNone()).toBe(true);
    expect(decodeSortedCursor('queue', 'due', 'asc', 'not a cursor').isNone()).toBe(true);
    expect(decodeSortedCursor('queue', 'due', 'asc', Buffer.from(JSON.stringify(['sqdA', 0, 1, 0, 0, 'x'])).toString('base64url')).isNone()).toBe(true);
    expect(decodeSortedCursor('queue', 'due', 'asc', Buffer.from(JSON.stringify(['sqdA', 0, 'a', 0, 0, ID.replaceAll('-', '')])).toString('base64url')).isNone()).toBe(true);
  });
});
