import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import type { RearmTimeRulesCommand } from '../../../application/rearm-time-rules.js';
import { AutomationTimeRulesRearmHandler } from '../automation-time-rules-rearm.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const RULE = '00000000-0000-7000-8000-0000000000b9';

const envelope = (type: string, payload: Record<string, unknown>, actor: EventEnvelope['actor'] = { type: 'AGENT', id: RULE }): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000a9',
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-10-25T12:00:00.000Z'),
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 2,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor,
  correlationId: 'automation:00000000-0000-7000-8000-0000000000a8',
  causationId: 'c',
  payload,
});

const handled = async (event: EventEnvelope): Promise<RearmTimeRulesCommand[]> => {
  const calls: RearmTimeRulesCommand[] = [];
  await new AutomationTimeRulesRearmHandler({ execute: (command) => Promise.resolve(void calls.push(command)) }).handle(event);
  return calls;
};

describe('AutomationTimeRulesRearmHandler (ADR-0085 §4: the changes of a ticket that may make a rule by time stop holding)', () => {
  it.each([
    'ticketing.ticket-status-changed',
    'ticketing.ticket-reopened',
    'ticketing.ticket-assigned',
    'ticketing.ticket-unassigned',
    'ticketing.ticket-priority-changed',
    'ticketing.ticket-topic-changed',
    'ticketing.ticket-company-changed',
    'ticketing.ticket-discarded',
    'ticketing.ticket-restored',
    'ticketing.sla-at-risk',
    'ticketing.sla-breached',
    'ticketing.reply-delivered',
    'ticketing.customer-message-added',
  ])('re-arms the rules of the ticket on %s, whoever made the change: a rule\'s change too', async (type) => {
    expect(await handled(envelope(type, { ticketId: TICKET.toUpperCase(), productId: PRODUCT }, { type: 'AUTOMATION', id: RULE }))).toEqual([{ ticketId: TICKET }]);
  });

  it('is a consumer of its own, and leaves the events that change nothing a condition reads', async () => {
    const handler = new AutomationTimeRulesRearmHandler({ execute: () => Promise.resolve() });
    expect(handler.consumer).toBe('automations-time-rules-rearm');
    expect(handler.eventTypes).not.toContain('ticketing.ticket-subject-changed');
    expect(await handled(envelope('ticketing.ticket-subject-changed', { ticketId: TICKET }))).toEqual([]);
  });

  it('fails for good an event whose contract has a ticket and this one has none', async () => {
    await expect(handled(envelope('ticketing.ticket-assigned', {}))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
