import { describe, expect, it } from 'vitest';
import { factsOf } from '../audit-entry.js';

describe('factsOf', () => {
  it('keeps the scalar facts of a payload: ids, states, counts, flags', () => {
    expect(factsOf({ ticketId: 't-1', from: 'OPEN', to: 'SOLVED', count: 3, escalated: false, closedAt: null })).toEqual({
      ticketId: 't-1',
      from: 'OPEN',
      to: 'SOLVED',
      count: 3,
      escalated: false,
      closedAt: null,
    });
  });

  it('drops nested values: a summary has facts, not documents', () => {
    expect(factsOf({ id: 'x', nested: { a: 1 }, list: [1, 2] })).toEqual({ id: 'x' });
  });

  it.each(['email', 'customerEmail', 'phone', 'contactName', 'body', 'subject', 'text', 'messageText', 'accessToken', 'password'])(
    'drops the personal-looking key %s even if a contract let it through (golden rule 7 backstop)',
    (key) => {
      expect(factsOf({ ticketId: 't-1', [key]: 'canary@example.test' })).toEqual({ ticketId: 't-1' });
    },
  );

  it('drops non-finite numbers and undefined', () => {
    expect(factsOf({ a: Number.NaN, b: undefined, c: Infinity, d: 1 })).toEqual({ d: 1 });
  });
});
