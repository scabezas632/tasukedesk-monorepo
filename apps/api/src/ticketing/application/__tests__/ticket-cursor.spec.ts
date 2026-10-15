import { describe, expect, it } from 'vitest';
import { NO_SLA_DUE } from '../../domain/ticket-sla.js';
import { decodeListCursor, decodeTicketCursor, encodeListCursor, encodeTicketCursor } from '../ticket-cursor.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const AT = new Date('2026-06-01T12:00:00.123Z');
const raw = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('the cursor of a ticket list (keyset pagination: the instant of creation and the id of the last ticket of a page)', () => {
  it('is opaque text that comes back as the instant and the id it was made from, to the millisecond', () => {
    const cursor = encodeTicketCursor({ createdAt: AT, id: ID });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/); // base64url: safe in a query string
    expect(decodeTicketCursor(cursor).unwrap()).toEqual({ createdAt: AT, id: ID });
  });

  it('reads any spelling of the id and hands it back in canonical text', () => {
    expect(decodeTicketCursor(raw([AT.getTime(), ID.toUpperCase()])).unwrap().id).toBe(ID);
  });

  it.each([
    ['text that is not base64url', '***'],
    ['an empty cursor', ''],
    ['something that is not JSON', Buffer.from('not json').toString('base64url')],
    ['an object instead of a pair', raw({ t: AT.getTime(), i: ID })],
    ['a pair with a third element', raw([AT.getTime(), ID, 'x'])],
    ['an instant that is text', raw(['2026-06-01', ID])],
    ['an instant that is not an integer', raw([1.5, ID])],
    ['a negative instant', raw([-1, ID])],
    ['an instant no date can hold', raw([8.64e15 + 1, ID])],
    ['an id that is not a UUID', raw([AT.getTime(), 'IBU-1'])],
    ['an id that is a number', raw([AT.getTime(), 7])],
    ['a cursor of 300 characters', 'a'.repeat(300)],
  ])('refuses %s, with None and never an error', (_, text) => {
    expect(decodeTicketCursor(text).isNone()).toBe(true);
  });
});

// A5: each sort of the agents' list has a cursor of its own, because each is a different keyset. A cursor from one sort is refused under another.
describe('the cursor of the agents\' list (one keyset per sort)', () => {
  it.each([
    ['newest', { sort: 'newest', createdAt: AT, id: ID }],
    ['oldest', { sort: 'oldest', createdAt: AT, id: ID }],
    ['priority', { sort: 'priority', createdAt: AT, id: ID, priorityRank: 2 }],
    // `createdAt` is the instant the sort orders by: the last activity, for triage; and the nearest due instant of a running SLA clock (ADR-0058 §4)
    ['triage', { sort: 'triage', createdAt: AT, id: ID, priorityRank: 1, slaDueKey: new Date('2026-06-02T09:00:00.000Z') }],
    ['triage, a ticket without a running clock', { sort: 'triage', createdAt: AT, id: ID, priorityRank: 3, slaDueKey: NO_SLA_DUE }],
  ] as const)('comes back as the sort, the instant, the id and (by priority) the rank it was made from: %s', (_, cursor) => {
    const text = encodeListCursor(cursor);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeListCursor(text).unwrap()).toEqual(cursor);
  });

  it('is a different cursor for each sort, even over the same ticket', () => {
    const texts = [encodeListCursor({ sort: 'newest', createdAt: AT, id: ID }), encodeListCursor({ sort: 'oldest', createdAt: AT, id: ID }), encodeListCursor({ sort: 'priority', createdAt: AT, id: ID, priorityRank: 0 }), encodeListCursor({ sort: 'triage', createdAt: AT, id: ID, priorityRank: 0, slaDueKey: AT })];
    expect(new Set(texts).size).toBe(4);
  });

  it('still reads the cursor of the plain list (the instant and the id) as a cursor of the newest sort, so the pair keeps working', () => {
    expect(decodeListCursor(encodeTicketCursor({ createdAt: AT, id: ID })).unwrap()).toEqual({ sort: 'newest', createdAt: AT, id: ID });
  });

  it.each([
    ['a sort that does not exist', raw(['sla', AT.getTime(), ID])],
    ['a priority cursor without its rank', raw(['priority', AT.getTime(), ID])],
    ['a rank outside the four', raw(['priority', AT.getTime(), ID, 4])],
    ['a rank that is not an integer', raw(['priority', AT.getTime(), ID, 1.5])],
    ['a rank on a sort that has none', raw(['newest', AT.getTime(), ID, 1])],
    ['a triage cursor without its rank', raw(['t', AT.getTime(), ID])],
    ['a triage rank outside the four', raw(['t', AT.getTime(), ID, 4])],
    ['a triage cursor without its due key (made before ADR-0058 §4)', raw(['t', AT.getTime(), ID, 1])],
    ['a triage due key that is not an instant', raw(['t', AT.getTime(), ID, 1, 'soon'])],
    ['a triage due key past the last instant', raw(['t', AT.getTime(), ID, 1, 8.64e15 + 1])],
    ['a triage cursor with a key too many', raw(['t', AT.getTime(), ID, 1, AT.getTime(), 2])],
    ['an id that is not a UUID', raw(['oldest', AT.getTime(), 'IBU-1'])],
    ['an instant that is negative', raw(['newest', -1, ID])],
    ['an object', raw({ s: 'newest' })],
    ['text that is not base64url', '***'],
  ])('refuses %s, with None', (_, text) => {
    expect(decodeListCursor(text).isNone()).toBe(true);
  });
});
