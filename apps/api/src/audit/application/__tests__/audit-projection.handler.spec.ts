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

  // ADR-0095 §8: the move joins both tickets in the trail: one entry, on the new ticket, naming both tickets, both products and both notes of the reason, by id.
  it('keeps both tickets and both products of a move, and never the reason a person wrote', async () => {
    const entries = new InMemoryAuditEntries();
    const ids = { fromTicketId: '00000000-0000-7000-8000-0000000000c1', toTicketId: '00000000-0000-7000-8000-0000000000c2', fromProductId: '00000000-0000-7000-8000-0000000000a1', toProductId: '00000000-0000-7000-8000-0000000000a2', fromNoteId: '00000000-0000-7000-8000-0000000000d1', toNoteId: '00000000-0000-7000-8000-0000000000d2' };
    await new AuditProjectionHandler(entries).handle({ ...envelope, type: 'ticketing.ticket-moved-to-product', aggregateId: ids.toTicketId, productId: ids.toProductId, payload: { ...ids, reasonText: 'Wrong product for Jane' } });
    expect(entries.entries[0]).toMatchObject({ eventType: 'ticketing.ticket-moved-to-product', aggregateId: ids.toTicketId, productId: ids.toProductId });
    expect(entries.entries[0]?.facts).toEqual(ids);
  });

  // ADR-0103 §7 (decided 2026-11-09): the MCP trail shows the client of a grant; the event type opens that key.
  it('keeps the client of a revoked MCP grant, read with the event type', async () => {
    const entries = new InMemoryAuditEntries();
    const payload = { grantId: '00000000-0000-7000-8000-0000000000f1', agentId: '00000000-0000-7000-8000-0000000000f2', client: 'claude', reason: 'REVOKED_BY_CLIENT' };
    await new AuditProjectionHandler(entries).handle({ ...envelope, type: 'mcp.grant-revoked', aggregateType: 'McpGrant', payload });
    expect(entries.entries[0]?.facts).toEqual(payload);
  });

  // ADR-0080 §10: personal quick replies are not audited; product and team ones are, with ids only.
  it('skips the events of a personal quick reply and keeps those of a product or team one', async () => {
    const entries = new InMemoryAuditEntries();
    const handler = new AuditProjectionHandler(entries);
    const reply = (scope: string, n: number): EventEnvelope => ({
      ...envelope,
      id: `00000000-0000-7000-8000-00000000010${n}`,
      type: 'canned-responses.canned-response-updated',
      aggregateType: 'CannedResponse',
      payload: { cannedResponseId: '00000000-0000-7000-8000-0000000000c9', productId: envelope.productId, scope, teamId: scope === 'TEAM' ? '00000000-0000-7000-8000-0000000000b1' : null },
    });
    await handler.handle(reply('PERSONAL', 1));
    await handler.handle(reply('PRODUCT', 2));
    await handler.handle(reply('TEAM', 3));
    expect(entries.entries.map((entry) => entry.eventId)).toEqual(['00000000-0000-7000-8000-000000000102', '00000000-0000-7000-8000-000000000103']);
    expect(entries.entries[1]?.facts).toMatchObject({ cannedResponseId: '00000000-0000-7000-8000-0000000000c9', teamId: '00000000-0000-7000-8000-0000000000b1' });
  });

  // ADR-0140 §3: a personal notice is not an action; its event exists for the Slack direct message, and the trail skips it. Subscriptions themselves stay audited.
  it('skips notifications.agent-notified (a personal notice) and keeps the other events of the notifications context', async () => {
    const entries = new InMemoryAuditEntries();
    const handler = new AuditProjectionHandler(entries);
    const notices = { ...envelope, id: '00000000-0000-7000-8000-000000000201', type: 'notifications.agent-notified', aggregateType: 'AgentNotification', payload: { noticeId: envelope.aggregateId, recipientId: envelope.aggregateId, kind: 'SUBSCRIPTION_TICKET' } };
    await handler.handle(notices);
    expect(entries.entries).toEqual([]);
    await handler.handle({ ...notices, id: '00000000-0000-7000-8000-000000000202', type: 'notifications.subscription-added', aggregateType: 'AgentSubscriptions', payload: { agentId: envelope.aggregateId, target: 'COMPANY', targetId: envelope.aggregateId } });
    expect(entries.entries.map((entry) => entry.eventType)).toEqual(['notifications.subscription-added']);
  });

  it('keeps an event of another context that happens to carry a PERSONAL scope', async () => {
    const entries = new InMemoryAuditEntries();
    await new AuditProjectionHandler(entries).handle({ ...envelope, payload: { scope: 'PERSONAL' } });
    expect(entries.entries).toHaveLength(1);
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
