import { describe, expect, it } from 'vitest';
import { DeliveryStatus } from '../../../domain/message.js';
import type { DeliveryStatus as Status } from '../../../domain/message.js';
import { isSearchableMessage, rankTicketMatches, SEARCHABLE_REPLY_STATUSES } from '../ticket-search-ranking.js';

const created: Record<string, number> = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 5 };
const newestOf = (ticketId: string): number | undefined => created[ticketId];

describe('rankTicketMatches (ADR-0082 §6 phase B)', () => {
  it('puts the tickets that match on subject, excerpt or number first, in the order of the engine', () => {
    const ranked = rankTicketMatches({ ticketMatches: ['a', 'c'], messageMatches: [{ ticketId: 'e', score: 9 }], newestOf, limit: 10 });
    expect(ranked).toEqual(['a', 'c', 'e']);
  });

  it('orders the tickets that match only by a message by their best message, then the newest, then the id', () => {
    const ranked = rankTicketMatches({
      ticketMatches: [],
      messageMatches: [
        { ticketId: 'a', score: 1 },
        { ticketId: 'b', score: 3 },
        { ticketId: 'a', score: 4 }, // a's best message
        { ticketId: 'c', score: 1 },
        { ticketId: 'e', score: 1 },
        { ticketId: 'f', score: 1 },
      ],
      newestOf,
      limit: 10,
    });
    expect(ranked).toEqual(['a', 'b', 'f', 'e', 'c']); // e and f are as new: the greater id first, as the stores sort `_id: -1`
  });

  it('answers a ticket once when it matches both on its fields and by messages, where its fields put it', () => {
    const ranked = rankTicketMatches({ ticketMatches: ['c', 'a'], messageMatches: [{ ticketId: 'a', score: 9 }, { ticketId: 'b', score: 1 }, { ticketId: 'b', score: 2 }], newestOf, limit: 10 });
    expect(ranked).toEqual(['c', 'a', 'b']);
  });

  it('leaves out a message match whose ticket is not a candidate (outside the scope or the filters: no newest)', () => {
    const ranked = rankTicketMatches({ ticketMatches: ['a'], messageMatches: [{ ticketId: 'unknown', score: 9 }, { ticketId: 'b', score: 1 }], newestOf, limit: 10 });
    expect(ranked).toEqual(['a', 'b']);
  });

  it('cuts the answer to the limit, the fields first', () => {
    expect(rankTicketMatches({ ticketMatches: ['a', 'b'], messageMatches: [{ ticketId: 'c', score: 1 }], newestOf, limit: 2 })).toEqual(['a', 'b']);
    expect(rankTicketMatches({ ticketMatches: ['a'], messageMatches: [{ ticketId: 'c', score: 1 }, { ticketId: 'd', score: 1 }], newestOf, limit: 2 })).toEqual(['a', 'd']);
  });

  it('answers nothing when nothing matches', () => {
    expect(rankTicketMatches({ ticketMatches: [], messageMatches: [], newestOf, limit: 10 })).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN])('refuses a limit of %s: a bug of the caller', (limit) => {
    expect(() => rankTicketMatches({ ticketMatches: ['a'], messageMatches: [], newestOf, limit })).toThrow(RangeError);
  });
});

describe('isSearchableMessage (golden rule 4)', () => {
  it('lets a message that is not a reply through: a customer message or an internal note', () => {
    expect(isSearchableMessage({ reply: null })).toBe(true);
  });

  it.each<[Status, boolean]>([
    [DeliveryStatus.SCHEDULED, false],
    [DeliveryStatus.CANCELLED, false],
    [DeliveryStatus.SENDING, true],
    [DeliveryStatus.SENT, true],
    [DeliveryStatus.FAILED, true],
  ])('a reply %s is searchable: %s', (status, searchable) => {
    expect(isSearchableMessage({ reply: { status } })).toBe(searchable);
    expect((SEARCHABLE_REPLY_STATUSES as readonly Status[]).includes(status)).toBe(searchable);
  });
});
