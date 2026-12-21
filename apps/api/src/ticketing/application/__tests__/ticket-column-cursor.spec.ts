import { describe, expect, it } from 'vitest';
import { decodeColumnCursor, decodeListCursor, decodeTicketCursor, encodeColumnCursor, encodeListCursor, isColumnSort } from '../ticket-cursor.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const FIELD = '00000000-0000-7000-8000-0000000000f1';
const raw = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

// ADR-0161 §9: the order of a column has a cursor of its own. It carries the order, the direction, the id of the last row and, for `customField`, the id of the field:
// never a subject, a name or a value, because it travels in the URL; the API reads the last row again within the scope of the agent.
describe('the cursor of an order by a column of the inbox (ADR-0161 §9)', () => {
  it('knows the new orders', () => {
    expect(['subject', 'status', 'assignee', 'lastMessage', 'customField'].every(isColumnSort)).toBe(true);
    expect(['newest', 'oldest', 'priority', 'triage', 'due', 'x'].some(isColumnSort)).toBe(false);
  });

  it.each([
    [{ sort: 'subject', direction: 'asc', id: ID }],
    [{ sort: 'status', direction: 'desc', id: ID }],
    [{ sort: 'priority', direction: 'desc', id: ID }],
    [{ sort: 'due', direction: 'asc', id: ID }],
    [{ sort: 'customField', direction: 'asc', fieldId: FIELD, id: ID }],
  ] as const)('comes back as the order, the direction and the id it was made from: %j', (cursor) => {
    const text = encodeColumnCursor(cursor);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(text.length).toBeLessThanOrEqual(200);
    expect(decodeColumnCursor(text).unwrap()).toEqual(cursor);
  });

  // The contract accepts a cursor of at most 200 characters (and so does the BFF of the panel): the longest one of every order must fit.
  it.each(['priority', 'due', 'subject', 'status', 'assignee', 'lastMessage', 'customField'] as const)('fits the 200 characters of the contract, in its longest form, for %s', (sort) => {
    const text = encodeColumnCursor({ sort, direction: 'desc', ...(sort === 'customField' ? { fieldId: FIELD } : {}), id: ID.replace(/0/g, 'f') });
    expect(text.length).toBeLessThanOrEqual(200);
    expect(decodeColumnCursor(text).isSome()).toBe(true);
  });

  it('carries nothing but ids and words of the vocabulary', () => {
    const parsed = JSON.parse(Buffer.from(encodeColumnCursor({ sort: 'customField', direction: 'asc', fieldId: FIELD, id: ID }), 'base64url').toString('utf8')) as unknown[];
    expect(parsed.every((part) => part === null || typeof part === 'string')).toBe(true);
  });

  it('is not read as a cursor of the other lists, nor are theirs read as one of a column', () => {
    const column = encodeColumnCursor({ sort: 'subject', direction: 'asc', id: ID });
    expect(decodeTicketCursor(column).isNone()).toBe(true);
    expect(decodeListCursor(column).isNone()).toBe(true);
    expect(decodeColumnCursor(encodeListCursor({ sort: 'newest', createdAt: new Date(1), id: ID })).isNone()).toBe(true);
    expect(decodeColumnCursor(encodeListCursor({ sort: 'priority', createdAt: new Date(1), id: ID, priorityRank: 1 })).isNone()).toBe(true);
  });

  it.each([
    ['text that is not base64url', '***'],
    ['an empty cursor', ''],
    ['something that is not JSON', Buffer.from('not json').toString('base64url')],
    ['an order that does not exist', raw(['c', 'newest', 'asc', null, ID])],
    ['a direction that does not exist', raw(['c', 'subject', 'up', null, ID])],
    ['an id that is not a UUID', raw(['c', 'subject', 'asc', null, 'IBU-1'])],
    ['a field with an order that has none', raw(['c', 'subject', 'asc', FIELD, ID])],
    ['a custom field order without its field', raw(['c', 'customField', 'asc', null, ID])],
    ['a field that is not an id', raw(['c', 'customField', 'asc', 'price', ID])],
    ['an extra key', raw(['c', 'subject', 'asc', null, ID, 'Factura'])],
    ['a cursor of 300 characters', 'a'.repeat(300)],
  ])('refuses %s, with None and never an error', (_, text) => {
    expect(decodeColumnCursor(text).isNone()).toBe(true);
  });
});
