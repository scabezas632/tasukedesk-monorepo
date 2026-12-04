import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomerSubscriptionRepository } from '../../../../../test/fakes/in-memory-customer-subscription.repository.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { SubscriptionTargetRef } from '../../../domain/customer-subscription.js';
import { PruneGoneSubscriptions } from '../../../application/prune-gone-subscriptions.js';
import { SubscriptionPruningHandler } from '../subscription-pruning.handler.js';

const AGENT = '00000000-0000-7000-8000-00000000ad01';
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const CONTACT = '00000000-0000-7000-8000-00000000c001';
const EVENT = '00000000-0000-7000-8000-0000000000c1';

const envelope = (payload: Record<string, unknown>): EventEnvelope => ({
  id: EVENT,
  type: 'products.product-deleted',
  schemaVersion: 1,
  occurredAt: new Date('2026-12-04T10:00:00.000Z'),
  aggregateType: 'Product',
  aggregateId: PRODUCT,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: AGENT },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

const setup = () => {
  const subscriptions = new InMemoryCustomerSubscriptionRepository();
  const events = new InMemoryEventRecorder();
  const customers = { existingOf: (): Promise<readonly SubscriptionTargetRef[]> => Promise.resolve([]) };
  const prune = new PruneGoneSubscriptions({
    subscriptions, customers, events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()), logger: new FakeAppLogger(),
  });
  return { subscriptions, events, handler: new SubscriptionPruningHandler(prune) };
};

describe('SubscriptionPruningHandler (ADR-0140 §1, ADR-0115 §3)', () => {
  it('has its own consumer and reacts to the deletion of a product only', () => {
    const { handler } = setup();
    expect(handler.consumer).toBe('notifications-subscription-pruning');
    expect(handler.eventTypes).toEqual(['products.product-deleted']);
  });

  it('runs the pruning as the system of the tenant of the event, whoever deleted the product', async () => {
    const { handler, subscriptions, events } = setup();
    await subscriptions.add({ id: '00000000-0000-7000-8000-000000000001', agentId: AGENT, target: 'CONTACT', targetId: CONTACT, createdAt: new Date('2026-12-03T10:00:00.000Z') });

    await handler.handle(envelope({ productId: PRODUCT }));

    expect(await subscriptions.countOf(AGENT)).toBe(0);
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: 'notifications.subscription-removed', actor: { type: 'SYSTEM', id: 'subscription-pruning' }, payload: { agentId: AGENT, target: 'CONTACT', targetId: CONTACT } });
  });

  it('fails for good on a payload that breaks the contract, without echoing it', async () => {
    const { handler } = setup();
    const failure = await handler.handle(envelope({ productId: 'secret@example.com' })).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(PermanentHandlerError);
    expect((failure as Error).message).not.toContain('secret');
  });
});
