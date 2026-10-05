import { describe, expect, it } from 'vitest';
import { decodeTicketCursor, encodeTicketCursor } from '../ticket-cursor.js';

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
