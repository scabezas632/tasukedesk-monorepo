import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_SIZE, decodeIdCursor, encodeIdCursor, MAX_PAGE_SIZE, pageBounds, pageOf } from '../page-query.js';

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
