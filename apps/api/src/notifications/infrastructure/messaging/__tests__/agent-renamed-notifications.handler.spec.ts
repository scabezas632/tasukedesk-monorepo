import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { expectErr } from '../../../../../test/support/result.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { NotificationsNotAllowedError } from '../../../domain/notification.errors.js';
import { NotifyRenamedAgent } from '../../../application/notify-renamed-agent.js';
import { AgentRenamedNotificationsHandler } from '../agent-renamed-notifications.handler.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const ADMIN = '00000000-0000-7000-8000-0000000000a9';
const EVENT = '00000000-0000-7000-8000-0000000000c1';

const envelope = (payload: Record<string, unknown>, id = EVENT): EventEnvelope => ({
  id,
  type: 'identity.agent-renamed',
  schemaVersion: 1,
  occurredAt: new Date('2026-11-06T10:00:00.000Z'),
  aggregateType: 'Agent',
  aggregateId: ADA,
  aggregateVersion: 3,
  tenantId: TEST_TENANT_ID,
  productId: null,
  actor: { type: 'AGENT', id: ADA },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

// ADR-0102 §3.6: the renamed agent hears of it in the bell, whoever renamed them, outside the rules of the organization.
describe('AgentRenamedNotificationsHandler', () => {
  let store: InMemoryAgentNotifications;
  let handler: AgentRenamedNotificationsHandler;

  beforeEach(() => {
    store = new InMemoryAgentNotifications();
    handler = new AgentRenamedNotificationsHandler(new NotifyRenamedAgent({ notifications: store, clock: new FakeClock(), ids: new FakeIdGenerator() }));
  });

  it('has its own stable inbox name and listens to identity.agent-renamed only', () => {
    expect(handler.consumer).toBe('notifications-agent-renamed');
    expect(handler.eventTypes).toEqual(['identity.agent-renamed']);
  });

  it('tells the renamed agent alone, with the provider the name came from and no ticket', async () => {
    await handler.handle(envelope({ agentId: ADA, provider: 'acme-entra' }));
    expect(store.all()).toEqual([expect.objectContaining({ recipientId: ADA, kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null, rename: { provider: 'acme-entra' }, sourceEventId: EVENT, readAt: null })]);
  });

  it('tells them of a rename by an admin without naming the admin', async () => {
    await handler.handle(envelope({ agentId: ADA, renamedBy: ADMIN }));
    expect(store.all().map((notice) => [notice.recipientId, notice.rename])).toEqual([[ADA, { provider: null }]]);
    expect(JSON.stringify(store.all())).not.toContain(ADMIN);
  });

  it('makes one notice of a redelivered event', async () => {
    await handler.handle(envelope({ agentId: ADA, provider: 'acme-entra' }));
    await handler.handle(envelope({ agentId: ADA, provider: 'acme-entra' }));
    expect(store.all()).toHaveLength(1);
  });

  it('fails for good on a payload that breaks its contract, without echoing it', async () => {
    const error = await handler.handle(envelope({ agentId: ADA, provider: 'acme-entra', name: 'Ada Lovelace' })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermanentHandlerError);
    expect(String(error)).not.toContain('Lovelace');
  });

  it('is the system\'s to send: any other actor is refused', async () => {
    const notify = new NotifyRenamedAgent({ notifications: store, clock: new FakeClock(), ids: new FakeIdGenerator() });
    expectErr(await notify.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [] }, sourceEventId: EVENT, agentId: ADA, provider: null }), NotificationsNotAllowedError);
    expect(store.all()).toEqual([]);
  });

  // ADR-0140 §3: the notice about the agent is announced like every notice, ids and the kind only.
  it('announces the notice it stores with notifications.agent-notified, and a redelivery announces nothing', async () => {
    const events = new InMemoryEventRecorder();
    const clock = new FakeClock();
    const announcing = { events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()) };
    const announced = new AgentRenamedNotificationsHandler(new NotifyRenamedAgent({ notifications: store, clock, ids: new FakeIdGenerator(), announcing }));
    await announced.handle(envelope({ agentId: ADA, provider: 'acme-entra' }));
    await announced.handle(envelope({ agentId: ADA, provider: 'acme-entra' }));
    const [notice] = store.all();
    expect(store.all()).toHaveLength(1);
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: 'notifications.agent-notified', aggregateType: 'AgentNotification', aggregateId: notice?.id, productId: null, payload: { noticeId: notice?.id, recipientId: ADA, kind: 'AGENT_RENAMED' } });
  });
});
