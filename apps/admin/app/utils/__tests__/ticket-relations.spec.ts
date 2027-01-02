import { describe, expect, it } from 'vitest';
import type { RelatedTicket, TicketListItem } from '@tasuke/sdk';
import { canRelateTickets, notRelatableReason, relatedMark, relatedTicketsUrl, relationCandidateQuery, relationCandidates, relationErrorKey } from '../ticket-relations';

const known = new Set(['tickets.related.notRelatable.OTHER_PRODUCT', 'tickets.related.limitReached', 'errors.TICKET_RELATION_NOT_ALLOWED', 'errors.UNKNOWN']);
const has = (key: string): boolean => known.has(key);

const related = (overrides: Partial<RelatedTicket> = {}): RelatedTicket => ({
  id: 'tk2',
  number: 'IBU-2',
  subject: 'Caída del portal',
  statusId: 's-open',
  statusCategory: 'OPEN',
  assigneeId: null,
  discard: null,
  relatedAt: '2026-10-21T10:00:00.000Z',
  ...overrides,
});
const listed = (id: string, overrides: Partial<TicketListItem> = {}): TicketListItem => ({ id, number: `IBU-${id}`, statusCategory: 'OPEN', discard: null, ...overrides }) as TicketListItem;

describe('the related tickets of a ticket (ADR-0076 §1)', () => {
  it('reads, relates and unrelates through the routes of the BFF, every id encoded', () => {
    expect(relatedTicketsUrl('tk1')).toBe('/api/tickets/tk1/related-tickets');
    expect(relatedTicketsUrl('tk1', 'a/b')).toBe('/api/tickets/tk1/related-tickets/a%2Fb');
  });

  it('offers to relate a ticket that is neither discarded nor closed; a solved one can be related', () => {
    expect(notRelatableReason({ discard: null, statusCategory: 'OPEN' })).toBeUndefined();
    expect(notRelatableReason({ discard: null, statusCategory: 'SOLVED' })).toBeUndefined();
    expect(notRelatableReason({ discard: null, statusCategory: 'CLOSED' })).toBe('CLOSED');
    expect(notRelatableReason({ discard: { reason: 'SPAM' }, statusCategory: 'NEW' })).toBe('DISCARDED');
    expect(notRelatableReason({ discard: null, statusCategory: 'OPEN', frozenAt: '2026-10-20T10:00:00.000Z' })).toBe('FROZEN'); // ADR-0191 §5
  });

  it('lets only the owner help desk relate, and only a ticket that takes relations', () => {
    expect(canRelateTickets(true, { discard: null, statusCategory: 'OPEN' })).toBe(true);
    expect(canRelateTickets(false, { discard: null, statusCategory: 'OPEN' })).toBe(false);
    expect(canRelateTickets(true, { discard: null, statusCategory: 'CLOSED' })).toBe(false);
  });

  it('marks a related ticket that is discarded or closed, and nothing else', () => {
    expect(relatedMark(related())).toBeUndefined();
    expect(relatedMark(related({ statusCategory: 'SOLVED' }))).toBeUndefined();
    expect(relatedMark(related({ statusCategory: 'CLOSED' }))).toBe('CLOSED');
    expect(relatedMark(related({ statusCategory: 'SOLVED', frozenAt: '2026-10-20T10:00:00.000Z' }))).toBe('FROZEN');
    expect(relatedMark(related({ discard: { reason: 'SPAM', discardedAt: '2026-10-20T10:00:00.000Z' } }))).toBe('DISCARDED');
  });

  it('asks the inbox for the newest tickets of the same product and help desk that take relations, or for one number', () => {
    const origin = { productId: 'p', ownerTeamId: 'desk' };
    expect(relationCandidateQuery(origin)).toEqual({ productId: 'p', ownerTeamId: 'desk', statusCategory: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED'], sort: 'newest', limit: 25 });
    expect(relationCandidateQuery(origin, ' ibu-42 ')).toMatchObject({ productId: 'p', ownerTeamId: 'desk', number: 'IBU-42' });
  });

  it('never offers the ticket itself, a ticket already related or one that takes no relation', () => {
    const items = [listed('tk1'), listed('tk2'), listed('tk3'), listed('tk4', { statusCategory: 'CLOSED' }), listed('tk5', { discard: { reason: 'SPAM', discardedAt: '2026-10-20T10:00:00.000Z' } })];
    expect(relationCandidates('tk1', [related({ id: 'tk2' })], items).map((item) => item.id)).toEqual(['tk3']);
  });

  it('says why the API refused a relation: the reason of TICKET_NOT_RELATABLE, the limit, or the code', () => {
    expect(relationErrorKey('TICKET_NOT_RELATABLE', 'OTHER_PRODUCT', has)).toBe('tickets.related.notRelatable.OTHER_PRODUCT');
    expect(relationErrorKey('TICKET_NOT_RELATABLE', 'SOMETHING_NEW', has)).toBe('errors.UNKNOWN');
    expect(relationErrorKey('RELATION_LIMIT_REACHED', undefined, has)).toBe('tickets.related.limitReached');
    expect(relationErrorKey('TICKET_RELATION_NOT_ALLOWED', undefined, has)).toBe('errors.TICKET_RELATION_NOT_ALLOWED');
    expect(relationErrorKey('NOT_A_CODE_WE_KNOW', undefined, has)).toBe('errors.UNKNOWN');
  });
});
