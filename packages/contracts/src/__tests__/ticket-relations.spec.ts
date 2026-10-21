import { describe, expect, it } from 'vitest';
import { MAX_RELATED_TICKETS, relatedTicketListSchema, relateTicketRequestSchema, ticketsRelatedSchema, ticketsUnrelatedSchema } from '../index.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const OTHER = '00000000-0000-7000-8000-0000000000a2';
const STATUS = '00000000-0000-7000-8000-0000000000b1';

const related = {
  id: OTHER,
  number: 'IBU-1042',
  subject: 'Login fails',
  statusId: STATUS,
  statusCategory: 'OPEN',
  assigneeId: null,
  discard: null,
  relatedAt: '2026-10-21T12:00:00.000Z',
};

describe('ticket relations (ADR-0076 §1)', () => {
  it('caps a ticket at 200 related tickets', () => {
    expect(MAX_RELATED_TICKETS).toBe(200);
  });

  it('relates by the id of the other ticket, strictly', () => {
    expect(relateTicketRequestSchema.parse({ relatedTicketId: OTHER })).toEqual({ relatedTicketId: OTHER });
    expect(relateTicketRequestSchema.safeParse({ relatedTicketId: 'IBU-1042' }).success).toBe(false);
    expect(relateTicketRequestSchema.safeParse({ relatedTicketId: OTHER, productId: TICKET }).success).toBe(false);
    expect(relateTicketRequestSchema.safeParse({}).success).toBe(false);
  });

  it('answers whether a relate or an unrelate changed anything (idempotent)', () => {
    expect(ticketsRelatedSchema.parse({ ticketId: TICKET, relatedTicketId: OTHER, related: false })).toEqual({ ticketId: TICKET, relatedTicketId: OTHER, related: false });
    expect(ticketsUnrelatedSchema.parse({ ticketId: TICKET, relatedTicketId: OTHER, unrelated: true })).toEqual({ ticketId: TICKET, relatedTicketId: OTHER, unrelated: true });
  });

  it('lists the related tickets with what a row of the ticket list shows, a discarded or closed one too', () => {
    expect(relatedTicketListSchema.parse({ items: [related] })).toEqual({ items: [related] });
    const discarded = { ...related, statusCategory: 'CLOSED', discard: { reason: 'SPAM', discardedAt: '2026-10-21T12:00:00.000Z' } };
    expect(relatedTicketListSchema.safeParse({ items: [discarded] }).success).toBe(true);
  });

  // golden rule 7: a response schema is an allowlist, so the customer's address never leaves even if the use case hands it over.
  it('strips what a row does not declare', () => {
    const parsed = relatedTicketListSchema.parse({ items: [{ ...related, contact: { email: 'jane@example.test' } }] });
    expect(parsed.items[0]).not.toHaveProperty('contact');
  });
});
