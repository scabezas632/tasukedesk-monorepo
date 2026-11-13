import { describe, expect, it } from 'vitest';
import { InMemoryTicketDependencyFactStore } from '../../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TicketDependencyFactsHandler } from '../ticket-dependency-facts.handler.js';

const DEPENDENCY = '00000000-0000-7000-8000-0000000000d1';
const ORIGIN_TICKET = '00000000-0000-7000-8000-0000000000c1';
const DEPENDENT_TICKET = '00000000-0000-7000-8000-0000000000c2';
const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TI = '00000000-0000-7000-8000-0000000000a2';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const OPENED_AT = new Date('2026-10-20T10:00:00.000Z');
const RESOLVED_AT = new Date('2026-10-20T12:00:00.000Z');
const REOPENED_AT = new Date('2026-10-20T15:00:00.000Z');

const payload = { originTicketId: ORIGIN_TICKET, originProductId: ORIGIN_PRODUCT, dependentTicketId: DEPENDENT_TICKET, dependentProductId: TI };

let eventCounter = 0;
const envelope = (type: string, occurredAt: Date, aggregateVersion: number, body: Record<string, unknown> = payload): EventEnvelope => {
  eventCounter += 1;
  return {
    id: `00000000-0000-7000-8000-0000000001${eventCounter.toString(16).padStart(2, '0')}`,
    type,
    schemaVersion: 1,
    occurredAt,
    aggregateType: 'TicketDependency',
    aggregateId: DEPENDENCY,
    aggregateVersion,
    tenantId: TEST_TENANT_ID,
    productId: ORIGIN_PRODUCT,
    actor: { type: 'AGENT', id: AGENT },
    correlationId: 'c',
    causationId: 'c',
    payload: body,
  };
};
const opened = () => envelope('ticketing.internal-request-opened', OPENED_AT, 1);
const resolved = () => envelope('ticketing.ticket-dependency-resolved', RESOLVED_AT, 2);
const reopened = () => envelope('ticketing.ticket-dependency-reopened', REOPENED_AT, 3);

describe('TicketDependencyFactsHandler (ADR-0110 §6)', () => {
  const setup = () => {
    const store = new InMemoryTicketDependencyFactStore();
    return { store, handler: new TicketDependencyFactsHandler(store) };
  };

  it('consumes the opening, the resolution and the reopening of a dependency', () => {
    const { handler } = setup();
    expect(handler.consumer).toBe('analytics-ticket-dependency-facts');
    expect(handler.eventTypes).toEqual(['ticketing.internal-request-opened', 'ticketing.ticket-dependency-resolved', 'ticketing.ticket-dependency-reopened']);
  });

  it('projects the ids and one transition per event, in version order whatever order they arrive in; a redelivery changes nothing', async () => {
    const { store, handler } = setup();
    for (const event of [reopened(), opened(), resolved(), opened(), reopened()]) await handler.handle(event);
    expect(store.facts).toEqual([
      {
        dependencyId: DEPENDENCY,
        ...payload,
        transitions: [
          { kind: 'OPENED', at: OPENED_AT, version: 1 },
          { kind: 'RESOLVED', at: RESOLVED_AT, version: 2 },
          { kind: 'REOPENED', at: REOPENED_AT, version: 3 },
        ],
      },
    ]);
  });

  it('fails for good on a payload that breaks its contract or an event it does not consume', async () => {
    const { handler } = setup();
    await expect(handler.handle(envelope('ticketing.internal-request-opened', OPENED_AT, 1, { ...payload, subject: 'VPN down' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(handler.handle(envelope('ticketing.tickets-related', OPENED_AT, 1, { ticketId: ORIGIN_TICKET, relatedTicketId: DEPENDENT_TICKET, productId: ORIGIN_PRODUCT }))).rejects.toBeInstanceOf(
      PermanentHandlerError,
    );
  });
});
