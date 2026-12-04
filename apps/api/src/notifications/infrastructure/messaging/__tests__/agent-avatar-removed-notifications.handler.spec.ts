import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { NotificationsNotAllowedError } from '../../../domain/notification.errors.js';
import { NotifyAgentOfAvatarRemoval } from '../../../application/notify-agent-of-avatar-removal.js';
import { AgentAvatarRemovedNotificationsHandler } from '../agent-avatar-removed-notifications.handler.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const ADMIN = '00000000-0000-7000-8000-0000000000a9';
const EVENT = '00000000-0000-7000-8000-0000000000c1';

const envelope = (payload: Record<string, unknown>, id = EVENT): EventEnvelope => ({
  id,
  type: 'identity.agent-avatar-removed',
  schemaVersion: 1,
  occurredAt: new Date('2026-11-07T10:00:00.000Z'),
  aggregateType: 'Agent',
  aggregateId: ADA,
  aggregateVersion: 4,
  tenantId: TEST_TENANT_ID,
  productId: null,
  actor: { type: 'AGENT', id: ADMIN },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

// ADR-0102 §2.10: the agent whose image an administrator removed hears of it in the bell, with the reason, outside the rules of the organization.
describe('AgentAvatarRemovedNotificationsHandler', () => {
  let store: InMemoryAgentNotifications;
  let handler: AgentAvatarRemovedNotificationsHandler;
  const notify = () => new NotifyAgentOfAvatarRemoval({ notifications: store, clock: new FakeClock(), ids: new FakeIdGenerator() });

  beforeEach(() => {
    store = new InMemoryAgentNotifications();
    handler = new AgentAvatarRemovedNotificationsHandler(notify());
  });

  it('has its own stable inbox name and listens to identity.agent-avatar-removed only', () => {
    expect(handler.consumer).toBe('notifications-agent-avatar-removed');
    expect(handler.eventTypes).toEqual(['identity.agent-avatar-removed']);
  });

  it.each(['INAPPROPRIATE', 'IMPERSONATION', 'OTHER'])('tells the agent alone that an administrator removed their image, with the reason %s, no ticket and no admin', async (reason) => {
    await handler.handle(envelope({ agentId: ADA, avatarVersion: 4, reason, removedBy: ADMIN }));
    expect(store.all()).toEqual([
      expect.objectContaining({ recipientId: ADA, kind: 'AGENT_AVATAR_REMOVED', ticketId: null, ticketNumber: null, productId: null, avatarRemoval: { reason }, sourceEventId: EVENT, readAt: null }),
    ]);
    expect(JSON.stringify(store.all())).not.toContain(ADMIN);
  });

  it('tells nothing of a removal without a reason: the agent removed it, or the system erased it (deactivation, reactivation)', async () => {
    await handler.handle(envelope({ agentId: ADA, avatarVersion: 4 }));
    expect(store.all()).toEqual([]);
  });

  it('tells nothing to an administrator who removed their own image through the administration route', async () => {
    await handler.handle(envelope({ agentId: ADMIN, avatarVersion: 2, reason: 'OTHER', removedBy: ADMIN }));
    expect(store.all()).toEqual([]);
  });

  it('makes one notice of a redelivered event', async () => {
    await handler.handle(envelope({ agentId: ADA, avatarVersion: 4, reason: 'INAPPROPRIATE', removedBy: ADMIN }));
    await handler.handle(envelope({ agentId: ADA, avatarVersion: 4, reason: 'INAPPROPRIATE', removedBy: ADMIN }));
    expect(store.all()).toHaveLength(1);
  });

  it('fails for good on a payload that breaks its contract (a free-text reason), without echoing it', async () => {
    const error = await handler.handle(envelope({ agentId: ADA, avatarVersion: 4, reason: 'Jane said it was rude', removedBy: ADMIN })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermanentHandlerError);
    expect(String(error)).not.toContain('Jane');
    expect(store.all()).toEqual([]);
  });

  it('is the system\'s to send: any other actor is refused', async () => {
    const command = { sourceEventId: EVENT, agentId: ADA, removedBy: ADMIN, reason: 'INAPPROPRIATE' } as const;
    expectErr(await notify().execute({ ...command, actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } }), NotificationsNotAllowedError);
    expect(store.all()).toEqual([]);
    expect(expectOk(await notify().execute({ ...command, actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }))).toEqual({ notified: true });
  });

  // ADR-0140 §3: the notice about the agent is announced like every notice, ids and the kind only; a removal nobody is told of announces nothing.
  it('announces the notice it stores with notifications.agent-notified, and a removal without a reason announces nothing', async () => {
    const events = new InMemoryEventRecorder();
    const clock = new FakeClock();
    const announcing = { events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()) };
    const announced = new AgentAvatarRemovedNotificationsHandler(new NotifyAgentOfAvatarRemoval({ notifications: store, clock, ids: new FakeIdGenerator(), announcing }));
    await announced.handle(envelope({ agentId: ADA, avatarVersion: 4 }));
    expect(events.events).toEqual([]);
    await announced.handle(envelope({ agentId: ADA, avatarVersion: 4, reason: 'OTHER', removedBy: ADMIN }));
    const [notice] = store.all();
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: 'notifications.agent-notified', aggregateId: notice?.id, payload: { noticeId: notice?.id, recipientId: ADA, kind: 'AGENT_AVATAR_REMOVED' } });
  });
});
