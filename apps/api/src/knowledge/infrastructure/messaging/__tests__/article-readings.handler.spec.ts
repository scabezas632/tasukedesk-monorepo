import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { LinkReadingsToTicket } from '../../../application/article-readings.js';
import { ArticleReadingsHandler } from '../article-readings.handler.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, CONTACT, TICKET, ID] = [id('aa'), id('cc'), id('d1'), id('e1')];
const OPENED_AT = new Date('2026-12-24T12:00:00.000Z');

const opened = (overrides: Record<string, unknown> = {}) => ({
  ticketId: TICKET, productId: PRODUCT, ownerTeamId: ID, statusId: ID, workflowVersion: 1, priority: 'NORMAL', source: 'WEB', contactId: CONTACT, topicId: null, messageId: ID, originKind: null, originTicketId: null, originMessageId: null, ...overrides,
});
const envelope = (payload: Record<string, unknown>): EventEnvelope => ({
  id: ID, type: 'ticketing.ticket-opened', schemaVersion: 1, occurredAt: OPENED_AT, aggregateType: 'Ticket', aggregateId: TICKET, aggregateVersion: 1, tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'SYSTEM', id: 'test' }, correlationId: ID, causationId: ID, payload,
});

/** ADR-0170 §11: `knowledge` learns of a ticket from its published event, and only of the ones a customer wrote. */
describe('ArticleReadingsHandler', () => {
  const make = () => {
    const linked: Array<Parameters<LinkReadingsToTicket['execute']>[0]> = [];
    return { linked, handler: new ArticleReadingsHandler({ execute: (ticket) => Promise.resolve(void linked.push(ticket)) }) };
  };

  it('links what the customer read to the ticket they opened, whatever the channel', async () => {
    const { linked, handler } = make();
    expect(handler.consumer).toBe('knowledge-article-readings');
    expect(handler.eventTypes).toEqual(['ticketing.ticket-opened']);
    for (const source of ['WEB', 'EMAIL', 'API']) await handler.handle(envelope(opened({ source })));
    await handler.handle(envelope(opened({ originKind: 'FOLLOW_UP', originTicketId: ID }))); // they wrote again after a closed ticket
    expect(linked).toEqual(Array(4).fill({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, openedAt: OPENED_AT }));
  });

  it.each([
    ['an internal request', { source: 'INTERNAL' }],
    ['a ticket moved from another product', { originKind: 'MOVE', originTicketId: ID }],
    ['a split', { originKind: 'SPLIT', originTicketId: ID, originMessageId: ID }],
    ['a ticket in triage, without a product yet', { productId: null, ownerTeamId: null, statusId: null, workflowVersion: null }],
  ])('leaves out %s', async (_name, overrides) => {
    const { linked, handler } = make();
    await handler.handle(envelope(opened(overrides)));
    expect(linked).toEqual([]);
  });

  it('fails for good for a payload that breaks its contract', async () => {
    const { linked, handler } = make();
    await expect(handler.handle(envelope({ ticketId: 'nada' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(linked).toEqual([]);
  });
});
