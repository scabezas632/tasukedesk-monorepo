import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../ticket.js';
import type { OpenInTriageInput } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';
import { InvalidTicketDataError } from '../ticketing.errors.js';

const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const ORIGINAL = '00000000-0000-7000-8000-0000000000e7';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-12T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });
const input = (overrides: Partial<OpenInTriageInput> = {}): OpenInTriageInput => ({
  number: expectOk(TicketNumber.of('TRI', 57)),
  source: 'EMAIL',
  contactId: CONTACT,
  contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null },
  firstMessageId: MESSAGE,
  firstMessageBody: 'My order never arrived',
  subject: 'Order 17',
  ...overrides,
});

describe('a ticket opened in triage (ADR-0018, ADR-0048 §3: mail that names no single product)', () => {
  it('has no product, owner team or status: it waits in PENDING_TRIAGE with its TRI number', () => {
    const ticket = expectOk(Ticket.openInTriage(input(), ctx));
    expect(ticket.toSnapshot()).toMatchObject({ number: 'TRI-57', productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' }, source: 'EMAIL', subject: 'Order 17', originalSubject: 'Order 17', excerpt: 'My order never arrived', messageCount: 1 });
    expect(ticket.pullEvents().map((event) => [event.type, event.payload])).toEqual([
      [
        'ticketing.ticket-opened',
        { ticketId: ticket.id, productId: null, ownerTeamId: null, statusId: null, workflowVersion: null, priority: 'NORMAL', source: 'EMAIL', contactId: CONTACT, topicId: null, messageId: MESSAGE, originKind: null, originTicketId: null, originMessageId: null },
      ],
    ]);
  });

  it.each<[string, Partial<OpenInTriageInput>, string]>([
    ['a number of a product', { number: expectOk(TicketNumber.of('IBU', 1)) }, 'number'],
    ['a source that is not e-mail (widget and API requests are refused, never triaged)', { source: 'WEB' }, 'source'],
    ['a contact without an address', { contact: { displayName: 'Jane', email: ' ', companyId: null } }, 'contact'],
  ])('refuses %s', (_, overrides, field) => {
    expect(expectErr(Ticket.openInTriage(input(overrides), ctx), InvalidTicketDataError).field).toBe(field);
  });

  describe('the reply to a ticket of an inactive product (ADR-0114 §4)', () => {
    const origin = { kind: 'INACTIVE_PRODUCT_REPLY', ticketId: ORIGINAL } as const;

    it('links to the ticket it answered by its origin, which the event names by id', () => {
      const ticket = expectOk(Ticket.openInTriage(input({ origin }), ctx));
      expect(ticket.origin).toEqual(origin);
      expect(ticket.pullEvents()[0]?.payload).toMatchObject({ productId: null, originKind: 'INACTIVE_PRODUCT_REPLY', originTicketId: ORIGINAL, originMessageId: null });
    });

    it('keeps the link when the help desk classifies it into a product', () => {
      const ticket = expectOk(Ticket.openInTriage(input({ origin }), ctx));
      expectOk(ticket.triage({ productId: PRODUCT, ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 }, ctx));
      expect(ticket.toSnapshot()).toMatchObject({ productId: PRODUCT, origin });
    });

    it.each<[string, NonNullable<OpenInTriageInput['origin']>]>([
      ['a follow-up (only a ticket of a product has one)', { kind: 'FOLLOW_UP', ticketId: ORIGINAL }],
      ['a move (a ticket in triage is classified, never moved into)', { kind: 'MOVE', ticketId: ORIGINAL }],
      ['an id that is not one', { kind: 'INACTIVE_PRODUCT_REPLY', ticketId: 'not-an-id' }],
    ])('refuses as its origin %s', (_, refused) => {
      expect(expectErr(Ticket.openInTriage(input({ origin: refused }), ctx), InvalidTicketDataError).field).toBe('origin');
    });
  });
});
