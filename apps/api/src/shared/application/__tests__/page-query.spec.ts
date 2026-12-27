import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAGE_SIZE,
  decodeIdCursor,
  decodeInstantCursor,
  decodeNumberCursor,
  encodeIdCursor,
  encodeInstantCursor,
  encodeNumberCursor,
  instantPageBounds,
  instantPageOf,
  MAX_PAGE_SIZE,
  numberPageBounds,
  numberPageOf,
  pageBounds,
  pageOf,
} from '../page-query.js';

const ID = '0192f4c2-7a10-7c3b-8d4e-5f6a7b8c9d0e';

describe('the cursor of a list ordered by id', () => {
  it('carries the id of the last row and nothing else, as opaque base64url text', () => {
    const cursor = encodeIdCursor(ID);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeIdCursor(cursor).unwrap()).toBe(ID);
  });

  it('answers the canonical id whatever the spelling of the one it was made of', () => {
    expect(decodeIdCursor(encodeIdCursor(ID.toUpperCase())).unwrap()).toBe(ID);
  });

  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  it.each([
    ['an empty text', ''],
    ['text that is not base64url', 'not a cursor!'],
    ['text that is not JSON', Buffer.from('nope').toString('base64url')],
    ['a JSON value that is not a one element list', encode({ id: ID })],
    ['a list of two', encode([ID, ID])],
    ['an id that is not a UUID', encode(['ada@example.test'])],
    ['a number', encode([42])],
    ['a text over the bound', 'A'.repeat(201)],
  ])('is none for %s', (_, text) => {
    expect(decodeIdCursor(text).isNone()).toBe(true);
  });
});

describe('the page of a list', () => {
  it('is 25 rows by default and at most 100', () => {
    expect([DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE]).toEqual([25, 100]);
    expect(pageBounds({})).toEqual({ ok: true, limit: 25, after: undefined });
  });

  it.each([1, 50, 100])('takes a limit of %i', (limit) => {
    expect(pageBounds({ limit })).toMatchObject({ ok: true, limit });
  });

  it.each([0, -1, 101, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('refuses a limit of %s, naming the field', (limit) => {
    expect(pageBounds({ limit })).toEqual({ ok: false, field: 'limit' });
  });

  it('starts after the id of a cursor it made, and refuses one it did not, naming the field and never the value', () => {
    expect(pageBounds({ cursor: encodeIdCursor(ID) })).toEqual({ ok: true, limit: 25, after: ID });
    expect(pageBounds({ cursor: 'bm90IGEgY3Vyc29y' })).toEqual({ ok: false, field: 'cursor' });
  });

  it('cuts the rows to the limit and promises a next page only when there was one more row (the store is asked for limit + 1)', () => {
    const rows = [{ id: 'c' }, { id: 'b' }, { id: 'a' }];
    expect(pageOf(rows, 2)).toEqual({ items: [{ id: 'c' }, { id: 'b' }], nextCursor: encodeIdCursor('b') });
    expect(pageOf(rows, 3)).toEqual({ items: rows, nextCursor: null });
    expect(pageOf([], 3)).toEqual({ items: [], nextCursor: null });
  });
});

// Some lists are ordered by a number the domain assigns and a unique index guards (the versions of a workflow), not by the id: the cursor carries that number.
describe('the cursor of a list ordered by a number', () => {
  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

  it('carries the number of the last row and nothing else, as opaque base64url text', () => {
    const cursor = encodeNumberCursor(7);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeNumberCursor(cursor).unwrap()).toBe(7);
  });

  it.each([
    ['an empty text', ''],
    ['text that is not base64url', 'not a cursor!'],
    ['text that is not JSON', Buffer.from('nope').toString('base64url')],
    ['a cursor of ids', encodeIdCursor(ID)],
    ['a JSON value that is not a one element list', encode({ number: 3 })],
    ['a list of two', encode([3, 4])],
    ['zero', encode([0])],
    ['a negative number', encode([-1])],
    ['a number that is not whole', encode([1.5])],
    ['a number that is not safe', encode([Number.MAX_SAFE_INTEGER + 2])],
    ['a number as text', encode(['3'])],
    ['a text over the bound', 'A'.repeat(201)],
  ])('is none for %s', (_, text) => {
    expect(decodeNumberCursor(text).isNone()).toBe(true);
  });

  it('is asked for like any page: 25 rows by default, the bounds of the limit, and the number of a cursor it made', () => {
    expect(numberPageBounds({})).toEqual({ ok: true, limit: 25, after: undefined });
    expect(numberPageBounds({ limit: 0 })).toEqual({ ok: false, field: 'limit' });
    expect(numberPageBounds({ cursor: encodeNumberCursor(4) })).toEqual({ ok: true, limit: 25, after: 4 });
    expect(numberPageBounds({ cursor: encodeIdCursor(ID) })).toEqual({ ok: false, field: 'cursor' });
  });

  it('cuts the rows to the limit and promises a next page only when there was one more row', () => {
    const rows = [{ number: 3 }, { number: 2 }, { number: 1 }];
    expect(numberPageOf(rows, 2)).toEqual({ items: [{ number: 3 }, { number: 2 }], nextCursor: encodeNumberCursor(2) });
    expect(numberPageOf(rows, 3)).toEqual({ items: rows, nextCursor: null });
  });
});

// Some lists are of people, the last one first: the day something was done, and who breaks a tie.
describe('the cursor of a list ordered by an instant', () => {
  const at = new Date('2026-12-26T10:00:00.123Z');

  it('carries the instant and the id of the last row and nothing else, as opaque base64url text', () => {
    const cursor = encodeInstantCursor({ at, id: ID });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeInstantCursor(cursor).unwrap()).toEqual({ at, id: ID });
    expect(decodeInstantCursor(encodeInstantCursor({ at, id: ID.toUpperCase() })).unwrap().id).toBe(ID);
  });

  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  it.each([
    ['an empty text', ''],
    ['text that is not base64url', 'not a cursor!'],
    ['text that is not JSON', Buffer.from('nope').toString('base64url')],
    ['the cursor of a list ordered by id', encodeIdCursor(ID)],
    ['a list of three', encode([at.getTime(), ID, ID])],
    ['an instant that is not a number', encode([at.toISOString(), ID])],
    ['a number that is no instant', encode([8.64e15 + 1, ID])],
    ['an id that is not a UUID', encode([at.getTime(), 'ada@example.test'])],
    ['a text over the bound', 'A'.repeat(201)],
  ])('is none for %s', (_, text) => {
    expect(decodeInstantCursor(text).isNone()).toBe(true);
  });

  it('is asked for like any page: 25 rows by default, the bounds of the limit, and the place of a cursor it made', () => {
    expect(instantPageBounds({})).toEqual({ ok: true, limit: 25, after: undefined });
    expect(instantPageBounds({ limit: 2, cursor: encodeInstantCursor({ at, id: ID }) })).toEqual({ ok: true, limit: 2, after: { at, id: ID } });
    expect(instantPageBounds({ limit: 101 })).toEqual({ ok: false, field: 'limit' });
    expect(instantPageBounds({ cursor: encodeIdCursor(ID) })).toEqual({ ok: false, field: 'cursor' });
  });

  it('cuts the rows to the limit and promises a next page only when there was one more row', () => {
    const rows = ['c', 'b', 'a'].map((id) => ({ at, id, name: `Name of ${id}` }));
    expect(instantPageOf(rows, 2)).toEqual({ items: rows.slice(0, 2), nextCursor: encodeInstantCursor({ at, id: 'b' }) });
    expect(instantPageOf(rows, 3)).toEqual({ items: rows, nextCursor: null });
    expect(instantPageOf([], 3)).toEqual({ items: [], nextCursor: null });
  });
});
