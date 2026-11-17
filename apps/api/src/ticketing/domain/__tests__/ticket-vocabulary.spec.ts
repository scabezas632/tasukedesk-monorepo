import { discardTicketRequestSchema, ticketingEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PRIORITY, DISCARD_REASONS, DISCARD_REQUEST_REASONS, IMPORT_SYSTEMS, isDiscardReason, isImportSystem, isMessageVisibility, isTicketPriority, isTicketSource, MESSAGE_VISIBILITIES, TICKET_ORIGIN_KINDS, TICKET_PRIORITIES, TICKET_SOURCES, TicketPriority } from '../ticket-vocabulary.js';

describe('the vocabulary of a ticket (docs/03, ADR-0020)', () => {
  it('has the four fixed priorities, NORMAL by default', () => {
    expect([...TICKET_PRIORITIES]).toEqual(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
    expect(DEFAULT_PRIORITY).toBe(TicketPriority.NORMAL);
  });

  // ADR-0110 §2: INTERNAL is a ticket opened from another ticket as an internal request, not an intake channel of a customer.
  it('has the three intake sources of docs/03 and INTERNAL: Slack is not one (ADR-0033 is only a proposal)', () => {
    expect([...TICKET_SOURCES]).toEqual(['WEB', 'EMAIL', 'API', 'INTERNAL']);
    expect(isTicketSource('SLACK')).toBe(false);
  });

  it('knows the help desks a ticket can be imported from (ADR-0078 §1)', () => {
    expect([...IMPORT_SYSTEMS]).toEqual(['ZENDESK']);
  });

  it('has the two visibilities of a message (golden rule 2)', () => {
    expect([...MESSAGE_VISIBILITIES]).toEqual(['PUBLIC', 'INTERNAL']);
  });

  it('freezes the sets: nothing widens them at runtime', () => {
    for (const set of [TICKET_PRIORITIES, TICKET_SOURCES, IMPORT_SYSTEMS, MESSAGE_VISIBILITIES, DISCARD_REASONS, DISCARD_REQUEST_REASONS, TICKET_ORIGIN_KINDS]) expect(Object.isFrozen(set)).toBe(true);
  });

  it.each([
    [isTicketPriority, ['LOW', 'NORMAL', 'HIGH', 'URGENT'], ['low', 'CRITICAL', '', 'NORMAL ']],
    [isTicketSource, ['WEB', 'EMAIL', 'API', 'INTERNAL'], ['web', 'SLACK', '', 'API ', 'internal']],
    [isImportSystem, ['ZENDESK'], ['zendesk', 'FRESHDESK', '', 'ZENDESK ']],
    [isMessageVisibility, ['PUBLIC', 'INTERNAL'], ['public', 'PRIVATE', '', 'INTERNAL ']],
    [isDiscardReason, ['SPAM', 'AUTOMATED', 'NOT_SUPPORT', 'MOVED'], ['spam', 'OTHER', '', 'SPAM ', 'moved']],
  ] as const)('%o accepts exactly its members, spelled exactly', (guard, accepted, refused) => {
    for (const value of accepted) expect(guard(value)).toBe(true);
    for (const value of refused) expect(guard(value)).toBe(false);
  });

  // The domain owns the sets and the contracts mirror them (zod-4): a value added to one and not to the other fails here.
  it('is the same set as the event contracts declare', () => {
    const shape = ticketingEventSchemas['ticketing.ticket-opened'].shape;
    expect([...shape.priority.options]).toEqual([...TICKET_PRIORITIES]);
    expect([...shape.source.options]).toEqual([...TICKET_SOURCES]);
    expect([...ticketingEventSchemas['ticketing.ticket-discarded'].shape.reason.options]).toEqual([...DISCARD_REASONS]);
    expect([...ticketingEventSchemas['ticketing.ticket-opened'].shape.originKind.unwrap().unwrap().options]).toEqual([...TICKET_ORIGIN_KINDS]);
    expect([...discardTicketRequestSchema.shape.reason.options]).toEqual([...DISCARD_REQUEST_REASONS]); // the API never takes MOVED (ADR-0095 §3)
  });

  it('has the three reasons to discard a ticket of ADR-0024, and MOVED of ADR-0095 §3, which only a move to another product gives', () => {
    expect([...DISCARD_REASONS]).toEqual(['SPAM', 'AUTOMATED', 'NOT_SUPPORT', 'MOVED']);
    expect([...DISCARD_REQUEST_REASONS]).toEqual(['SPAM', 'AUTOMATED', 'NOT_SUPPORT']);
  });

  it('knows the tickets a ticket is born from: a follow-up, a split, a move and a reply to a ticket of an inactive product (ADR-0035, ADR-0095 §4, ADR-0114 §4)', () => {
    expect([...TICKET_ORIGIN_KINDS]).toEqual(['FOLLOW_UP', 'SPLIT', 'MOVE', 'INACTIVE_PRODUCT_REPLY']);
  });
});
