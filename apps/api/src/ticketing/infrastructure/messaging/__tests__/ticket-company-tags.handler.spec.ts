import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { RefreshTicketCompanyTags } from '../../../application/refresh-ticket-company-tags.js';
import { TicketCompanyTagsHandler } from '../ticket-company-tags.handler.js';

const ID = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000f1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const MESSAGE = '00000000-0000-7000-8000-0000000000ca';
const ACME = '00000000-0000-7000-8000-0000000000d1';
const CHURN = '00000000-0000-7000-8000-0000000000a1';

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: ID, type, schemaVersion: 1, occurredAt: new Date('2026-10-30T09:00:00.000Z'), aggregateType: 'Ticket', aggregateId: TICKET, aggregateVersion: 2,
  tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'SYSTEM', id: 'test' }, correlationId: 'corr', causationId: 'cause', payload,
});

/** ADR-0091 §4: the consumer that keeps the inbox's read field `companyTagIds`; it only translates each event into a refresh of what it may have changed. */
describe('TicketCompanyTagsHandler', () => {
  const make = () => {
    const calls: string[] = [];
    const refresh = {
      ofCompany: (productId: string, companyId: string) => Promise.resolve(void calls.push(`company ${productId} ${companyId}`)),
      ofTicket: (ticketId: string) => Promise.resolve(void calls.push(`ticket ${ticketId}`)),
    } as unknown as RefreshTicketCompanyTags;
    return { calls, handler: new TicketCompanyTagsHandler(refresh) };
  };

  it('listens, under a consumer name of its own, to a change of a company\'s tags and to every event that gives a ticket its product or its company', () => {
    const { handler } = make();
    expect(handler.consumer).toBe('ticketing-company-tags');
    expect([...handler.eventTypes].sort()).toEqual(['products.company-tags-changed', 'ticketing.ticket-company-changed', 'ticketing.ticket-imported', 'ticketing.ticket-opened', 'ticketing.ticket-triaged']);
  });

  it('refreshes every ticket of the company in the product on a change of its tags, never with the set the event carried', async () => {
    const { handler, calls } = make();
    await handler.handle(envelope('products.company-tags-changed', { companyId: ACME, productId: PRODUCT, tagIds: [CHURN] }));
    expect(calls).toEqual([`company ${PRODUCT} ${ACME}`]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['ticketing.ticket-company-changed', { ticketId: TICKET, productId: PRODUCT, from: null, to: ACME }],
    ['ticketing.ticket-triaged', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 }],
    ['ticketing.ticket-opened', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'API', contactId: CONTACT, topicId: null, messageId: MESSAGE }],
  ])('refreshes the ticket of %s', async (type, payload) => {
    const { handler, calls } = make();
    await handler.handle(envelope(type, payload));
    expect(calls).toEqual([`ticket ${TICKET}`]);
  });

  it('does not ask for a ticket opened in triage: without a product it has no company tags', async () => {
    const { handler, calls } = make();
    await handler.handle(envelope('ticketing.ticket-opened', { ticketId: TICKET, productId: null, ownerTeamId: null, statusId: null, workflowVersion: null, priority: 'NORMAL', source: 'EMAIL', contactId: CONTACT, topicId: null, messageId: MESSAGE }));
    expect(calls).toEqual([]);
  });

  it('fails for good on a payload that breaks its contract, without echoing it', async () => {
    const { handler } = make();
    const failure = handler.handle(envelope('products.company-tags-changed', { companyId: ACME, productId: PRODUCT, tagIds: ['secret tag name'] }));
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/secret/);
    await expect(handler.handle(envelope('ticketing.ticket-company-changed', { ticketId: 'ticket' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
