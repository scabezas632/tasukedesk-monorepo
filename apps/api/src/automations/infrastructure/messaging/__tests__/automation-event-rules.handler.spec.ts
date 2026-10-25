import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import type { RunEventRulesCommand } from '../../../application/run-event-rules.js';
import { AutomationEventRulesHandler } from '../automation-event-rules.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const EVENT = '00000000-0000-7000-8000-0000000000a9';
const OTHER = '00000000-0000-7000-8000-0000000000b9';

const envelope = (type: string, payload: Record<string, unknown>, overrides: Partial<EventEnvelope> = {}): EventEnvelope => ({
  id: EVENT,
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-10-24T12:00:00.000Z'),
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 2,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: OTHER },
  correlationId: OTHER,
  causationId: OTHER,
  payload,
  ...overrides,
});

const handled = async (event: EventEnvelope): Promise<RunEventRulesCommand[]> => {
  const calls: RunEventRulesCommand[] = [];
  await new AutomationEventRulesHandler({ execute: (command) => Promise.resolve(void calls.push(command)) }).handle(event);
  return calls;
};

describe('AutomationEventRulesHandler (ADR-0085 §1: the events of a ticket the rules by event run on)', () => {
  it.each([
    ['ticketing.ticket-opened', { ticketId: TICKET, productId: PRODUCT }, 'TICKET_CREATED'],
    ['ticketing.customer-message-added', { ticketId: TICKET, productId: PRODUCT, visibility: 'PUBLIC' }, 'CUSTOMER_REPLIED'],
    ['ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, 'STATUS_CHANGED'],
    ['ticketing.ticket-reopened', { ticketId: TICKET, productId: PRODUCT }, 'STATUS_CHANGED'],
    ['ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT }, 'ASSIGNEE_CHANGED'],
    ['ticketing.ticket-unassigned', { ticketId: TICKET, productId: PRODUCT }, 'ASSIGNEE_CHANGED'],
    ['ticketing.ticket-priority-changed', { ticketId: TICKET, productId: PRODUCT }, 'PRIORITY_CHANGED'],
    ['ticketing.ticket-topic-changed', { ticketId: TICKET, productId: PRODUCT }, 'TOPIC_CHANGED'],
    ['ticketing.sla-breached', { ticketId: TICKET, productId: PRODUCT }, 'SLA_BREACHED'],
    ['ticketing.escalation-window-opened', { ticketId: TICKET, productId: PRODUCT, escalationId: OTHER }, 'ESCALATION_CREATED'],
  ])('runs the rules of %s as %s', async (type, payload, event) => {
    expect(await handled(envelope(type, payload))).toEqual([{ tenantId: TEST_TENANT_ID, event, ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT }]);
  });

  it('runs nothing for a ticket without a product (in triage): it has no rules', async () => {
    expect(await handled(envelope('ticketing.ticket-opened', { ticketId: TICKET, productId: null }, { productId: null }))).toEqual([]);
    expect(await handled(envelope('ticketing.customer-message-added', { ticketId: TICKET, productId: null }, { productId: null }))).toEqual([]);
  });

  it('never runs on what an automation did, nor on what the system did in the chain of an automation (no chaining, §4)', async () => {
    expect(await handled(envelope('ticketing.ticket-priority-changed', { ticketId: TICKET, productId: PRODUCT }, { actor: { type: 'AUTOMATION', id: OTHER } }))).toEqual([]);
    expect(await handled(envelope('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, { actor: { type: 'SYSTEM', id: 'escalation-sync' }, correlationId: `automation:${OTHER}` }))).toEqual([]);
  });

  it('runs on what the system did on its own, such as the automatic status of the conversation', async () => {
    expect(await handled(envelope('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, { actor: { type: 'SYSTEM', id: 'reply-delivered-effects' } }))).toHaveLength(1);
  });

  it('listens to no imported ticket: an import records its own event, never ticket-opened', () => {
    expect(new AutomationEventRulesHandler({ execute: () => Promise.resolve() }).eventTypes).not.toContain('ticketing.ticket-imported');
  });
});
