import { describe, expect, it } from 'vitest';
import { InMemoryAuditEntries } from '../../../../test/in-memory/in-memory-audit-entries.js';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import { AuditProjectionHandler } from '../audit-projection.handler.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const envelope: EventEnvelope = {
  id: '00000000-0000-7000-8000-000000000001',
  type: 'ticketing.ticket-status-changed',
  schemaVersion: 1,
  occurredAt: new Date('2026-01-01T00:00:00.000Z'),
  aggregateType: 'Ticket',
  aggregateId: '00000000-0000-7000-8000-0000000000aa',
  aggregateVersion: 4,
  tenantId: TEST_TENANT_ID,
  productId: '00000000-0000-7000-8000-0000000000bb',
  actor: { type: 'AGENT', id: 'agent-1' },
  correlationId: 'corr-1',
  causationId: 'cause-1',
  payload: { from: 'OPEN', to: 'SOLVED', contactEmail: 'canary@example.test', nested: { x: 1 } },
};

describe('AuditProjectionHandler', () => {
  it('listens to every event under the stable consumer name "audit"', () => {
    const handler = new AuditProjectionHandler(new InMemoryAuditEntries());
    expect(handler.consumer).toBe('audit');
    expect(handler.eventTypes).toBe('*');
  });

  it('appends an entry with the event facts, the tenant, the actor and the time the event occurred', async () => {
    const entries = new InMemoryAuditEntries();
    await new AuditProjectionHandler(entries).handle(envelope);
    expect(entries.entries).toEqual([
      {
        eventId: envelope.id,
        eventType: 'ticketing.ticket-status-changed',
        aggregateType: 'Ticket',
        aggregateId: envelope.aggregateId,
        aggregateVersion: 4,
        tenantId: TEST_TENANT_ID,
        productId: envelope.productId,
        actor: { type: 'AGENT', id: 'agent-1' },
        occurredAt: envelope.occurredAt,
        correlationId: 'corr-1',
        facts: { from: 'OPEN', to: 'SOLVED' }, // no personal data, no nested documents
      },
    ]);
  });

  // ADR-0071 §4: who assigned it (the actor), to whom and from whom, by id.
  it('keeps who assigned an escalation, to whom and from whom', async () => {
    const entries = new InMemoryAuditEntries();
    const payload = { escalationId: '00000000-0000-7000-8000-0000000000e1', agentId: '00000000-0000-7000-8000-0000000000e2', previousAgentId: '00000000-0000-7000-8000-0000000000e3', level: 2 };
    await new AuditProjectionHandler(entries).handle({ ...envelope, type: 'escalations.escalation-assigned', aggregateType: 'Escalation', payload });
    expect(entries.entries[0]).toMatchObject({ actor: { type: 'AGENT', id: 'agent-1' }, facts: payload });
  });

  it('is idempotent on its own: handling the same event twice leaves one entry', async () => {
    const entries = new InMemoryAuditEntries();
    const handler = new AuditProjectionHandler(entries);
    await handler.handle(envelope);
    await handler.handle(envelope);
    expect(entries.entries).toHaveLength(1);
  });

  it('lets a storage failure propagate so the dispatcher retries the event', async () => {
    const entries = new InMemoryAuditEntries();
    entries.failWith = new Error('mongo down');
    await expect(new AuditProjectionHandler(entries).handle(envelope)).rejects.toThrow('mongo down');
  });
});
