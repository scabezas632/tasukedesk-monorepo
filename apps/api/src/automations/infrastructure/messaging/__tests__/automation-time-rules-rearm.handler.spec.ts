import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import type { RearmCompanyTimeRulesCommand, RearmTimeRulesCommand } from '../../../application/rearm-time-rules.js';
import { workflowMigrationCorrelationOf } from '../../../../shared/kernel/workflow-migration.js';
import { AutomationTimeRulesRearmHandler } from '../automation-time-rules-rearm.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const RULE = '00000000-0000-7000-8000-0000000000b9';
const ACME = '00000000-0000-7000-8000-0000000000d1';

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

const handled = async (event: EventEnvelope): Promise<Array<RearmTimeRulesCommand | RearmCompanyTimeRulesCommand>> => {
  const calls: Array<RearmTimeRulesCommand | RearmCompanyTimeRulesCommand> = [];
  const record = (command: RearmTimeRulesCommand | RearmCompanyTimeRulesCommand): Promise<void> => Promise.resolve(void calls.push(command));
  await new AutomationTimeRulesRearmHandler({ execute: record, executeForCompany: record }).handle(event);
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
    'ticketing.ticket-tags-changed', // ADR-0091 §5
    'ticketing.ticket-custom-fields-changed', // ADR-0118 §13: a custom field condition may stop holding
  ])('re-arms the rules of the ticket on %s, whoever made the change: a rule\'s change too', async (type) => {
    expect(await handled(envelope(type, { ticketId: TICKET.toUpperCase(), productId: PRODUCT }, { type: 'AUTOMATION', id: RULE }))).toEqual([{ ticketId: TICKET }]);
  });

  // ADR-0142 §6: the event rules ignore a pass of tickets to the current workflow, but a ticket the pass moved of status starts counting its time again.
  it('re-arms the rules of the ticket on a status change made by a pass of tickets to the current workflow', async () => {
    const pass = { ...envelope('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT }, { type: 'SYSTEM', id: 'workflow-migration' }), correlationId: workflowMigrationCorrelationOf(RULE) };
    expect(await handled(pass)).toEqual([{ ticketId: TICKET }]);
  });

  // ADR-0091 §5: «un cambio de etiquetas … de su empresa cuenta como cambio del ticket».
  it('re-arms the rules of the tickets of a company in a product when the tags of the company change there', async () => {
    const event = { ...envelope('products.company-tags-changed', { companyId: ACME.toUpperCase(), productId: PRODUCT, tagIds: [] }), aggregateType: 'TagCatalog', aggregateId: PRODUCT };
    expect(await handled(event)).toEqual([{ productId: PRODUCT, companyId: ACME }]);
    await expect(handled({ ...event, payload: { productId: PRODUCT, tagIds: [] } })).rejects.toBeInstanceOf(PermanentHandlerError);
  });

  it('is a consumer of its own, and leaves the events that change nothing a condition reads', async () => {
    const handler = new AutomationTimeRulesRearmHandler({ execute: () => Promise.resolve(), executeForCompany: () => Promise.resolve() });
    expect(handler.consumer).toBe('automations-time-rules-rearm');
    expect(handler.eventTypes).not.toContain('ticketing.ticket-subject-changed');
    expect(await handled(envelope('ticketing.ticket-subject-changed', { ticketId: TICKET }))).toEqual([]);
  });

  it('fails for good an event whose contract has a ticket and this one has none', async () => {
    await expect(handled(envelope('ticketing.ticket-assigned', {}))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
