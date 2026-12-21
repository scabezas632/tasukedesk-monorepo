import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { RefreshEscalationQueueOrder } from '../../../application/refresh-escalation-queue-order.js';
import { EscalationQueueOrderHandler } from '../escalation-queue-order.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const ESCALATION = '00000000-0000-7000-8000-0000000000d1';
const TEAM = '00000000-0000-7000-8000-0000000000c2';

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: 'e-1',
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-12-21T12:00:00.000Z'),
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 3,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000e1' },
  correlationId: 'c-1',
  causationId: 'c-1',
  payload,
});

describe('EscalationQueueOrderHandler (ADR-0161 §9)', () => {
  const calls: string[] = [];
  const refresh = {
    forTicket: (id: string) => Promise.resolve(void calls.push(`ticket:${id}`)).then(() => ({ refreshed: 0 })),
    forEscalation: (id: string) => Promise.resolve(void calls.push(`escalation:${id}`)).then(() => ({ refreshed: 0 })),
  } as unknown as RefreshEscalationQueueOrder;
  const handler = new EscalationQueueOrderHandler(refresh);

  it('has its own consumer name and listens to the five events that move the first ticket or what it shows', () => {
    expect(handler.consumer).toBe('escalations-queue-order-copy');
    expect([...handler.eventTypes]).toEqual(['ticketing.ticket-priority-changed', 'ticketing.ticket-subject-changed', 'escalations.escalation-opened', 'escalations.ticket-linked', 'escalations.ticket-unlinked']);
  });

  it('refreshes by ticket on a priority or subject change, and by escalation on an opened, linked or unlinked one', async () => {
    calls.length = 0;
    await handler.handle(envelope('ticketing.ticket-subject-changed', { ticketId: TICKET, productId: PRODUCT }));
    await handler.handle(envelope('escalations.ticket-linked', { escalationId: ESCALATION, productId: PRODUCT, ticketId: TICKET, windowKey: TICKET, teamId: TEAM }));
    await handler.handle(envelope('escalations.ticket-unlinked', { escalationId: ESCALATION, productId: PRODUCT, ticketId: TICKET, windowKey: TICKET, teamId: TEAM }));
    expect(calls).toEqual([`ticket:${TICKET}`, `escalation:${ESCALATION}`, `escalation:${ESCALATION}`]);
  });

  it('fails permanently, without echoing the payload, when it breaks the contract', async () => {
    const failure = await handler.handle(envelope('ticketing.ticket-priority-changed', { ticketId: 'secret-subject' })).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PermanentHandlerError);
    expect(String((failure as Error).message)).not.toContain('secret-subject');
  });
});
