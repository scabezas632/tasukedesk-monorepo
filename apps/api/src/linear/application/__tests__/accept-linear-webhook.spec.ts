import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryLinearConnectionRepository, InMemoryLinearWebhookDeliveries } from '../../../../test/fakes/in-memory-linear.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { LinearConnection } from '../../domain/linear-connection.js';
import { AcceptLinearWebhook, linearWebhookTaskKeyOf, PROCESS_LINEAR_WEBHOOK_TASK } from '../accept-linear-webhook.js';
import type { LinearCommentChange, LinearWebhookDelivery } from '../linear-webhook-events.js';
import type { LinearWebhookDeliveries } from '../ports/linear-webhook-deliveries.js';

const APP = 'app-user-1';
const WORKSPACE = 'org-1';
const DELIVERY = '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f';
const COMMENT: LinearCommentChange = { kind: 'COMMENT', action: 'create', commentId: 'c1', issueId: 'i1', body: 'Secret comment body', userId: 'grace', userEmail: 'grace@example.com' };
const actor = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-webhook' } as const;

/** ADR-0124 §7: a verified delivery of the organization's workspace is recorded once (the inbox) and its work scheduled; anything else is answered and dropped. */
describe('AcceptLinearWebhook', () => {
  let clock: FakeClock;
  let connections: InMemoryLinearConnectionRepository;
  let deliveries: InMemoryLinearWebhookDeliveries;
  let scheduler: InMemoryScheduler;
  let logger: FakeAppLogger;
  let contexts: DefaultDomainContextFactory;
  let accept: AcceptLinearWebhook;

  const delivery = (over: Partial<LinearWebhookDelivery> = {}): LinearWebhookDelivery => ({ deliveryId: DELIVERY, workspaceId: WORKSPACE, actorId: 'grace', event: COMMENT, ...over });
  const connect = async (): Promise<LinearConnection> => {
    const ctx = contexts.create({ actor });
    const connection = expectOk(
      LinearConnection.connect({ workspace: { id: WORKSPACE, name: 'Acme', urlKey: 'acme' }, appActorId: APP, tokens: { accessToken: 'a' as SealedSecret, refreshToken: 'r' as SealedSecret, accessExpiresAt: new Date('2026-11-28T12:00:00.000Z') } }, ctx),
    );
    expectOk(await connections.save(connection));
    return (await connections.find()).unwrap();
  };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
    connections = new InMemoryLinearConnectionRepository();
    deliveries = new InMemoryLinearWebhookDeliveries();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    logger = new FakeAppLogger();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    accept = new AcceptLinearWebhook({ connections, deliveries, scheduler, unitOfWork: new InMemoryUnitOfWork(), clock, logger });
  });

  it('records the delivery with its event and schedules one task that processes it, by its id only', async () => {
    await connect();

    expect(await accept.execute({ actor, delivery: delivery() })).toBe('ACCEPTED');

    expect(deliveries.all()).toEqual([{ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: clock.now(), event: COMMENT }]);
    expect(scheduler.tasks).toEqual([expect.objectContaining({ type: PROCESS_LINEAR_WEBHOOK_TASK, payload: { deliveryId: DELIVERY }, runAt: clock.now(), dedupeKey: linearWebhookTaskKeyOf(DELIVERY) })]);
    expect(PROCESS_LINEAR_WEBHOOK_TASK).toBe('linear.process-webhook');
  });

  it('answers a delivery Linear sends again as a duplicate and does nothing more while its task is there', async () => {
    await connect();
    await accept.execute({ actor, delivery: delivery() });

    expect(await accept.execute({ actor, delivery: delivery() })).toBe('DUPLICATE');

    expect(deliveries.all()).toHaveLength(1);
    expect(scheduler.tasks).toHaveLength(1);
  });

  it('schedules the task again for a delivery recorded whose work is not done and that has no task: the inbox recovers itself, with the same key', async () => {
    await connect();
    await deliveries.record({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: clock.now(), event: COMMENT }); // its task was lost

    expect(await accept.execute({ actor, delivery: delivery() })).toBe('DUPLICATE');

    expect(scheduler.tasks).toEqual([expect.objectContaining({ type: PROCESS_LINEAR_WEBHOOK_TASK, payload: { deliveryId: DELIVERY }, dedupeKey: linearWebhookTaskKeyOf(DELIVERY) })]);
    expect(deliveries.all()).toHaveLength(1);
  });

  it('schedules nothing for a duplicate of a delivery already processed', async () => {
    await connect();
    await accept.execute({ actor, delivery: delivery() });
    scheduler.complete(linearWebhookTaskKeyOf(DELIVERY));
    await (deliveries as LinearWebhookDeliveries).markProcessed(DELIVERY, clock.now());

    expect(await accept.execute({ actor, delivery: delivery() })).toBe('DUPLICATE');

    expect(scheduler.tasks).toEqual([]);
  });

  it('lets a failed record propagate (the loser of two racing copies, for Linear to retry) and schedules nothing', async () => {
    await connect();
    deliveries.record = () => Promise.reject(new Error('E11000 duplicate key: linear_webhook_deliveries'));

    await expect(accept.execute({ actor, delivery: delivery() })).rejects.toThrow(/E11000/);

    expect(scheduler.tasks).toEqual([]);
  });

  it.each([
    ['the organization has no Linear connection', () => Promise.resolve(), delivery(), 'NOT_CONNECTED'],
    ['the delivery is of another workspace than the connected one', connect, delivery({ workspaceId: 'org-9' }), 'NOT_CONNECTED'],
    ['the app itself made the change (its actor is the app user)', connect, delivery({ actorId: APP }), 'OWN_CHANGE'],
    ['the app itself wrote the comment', connect, delivery({ actorId: null, event: { ...COMMENT, userId: APP } }), 'OWN_CHANGE'],
  ])('ignores the delivery when %s: nothing recorded, nothing scheduled', async (_, arrange, input, reason) => {
    await arrange();

    expect(await accept.execute({ actor, delivery: input })).toBe('IGNORED');

    expect(deliveries.all()).toEqual([]);
    expect(scheduler.tasks).toEqual([]);
    expect(logger.infos).toEqual([{ event: 'linear_webhook_ignored', fields: { deliveryId: input.deliveryId, kind: input.event.kind, reason } }]);
  });

  it('takes only the revocation of the app while the connection is REVOKED', async () => {
    const connection = await connect();
    connection.markRevoked(contexts.create({ actor }));
    expectOk(await connections.save(connection));

    expect(await accept.execute({ actor, delivery: delivery() })).toBe('IGNORED');
    expect(logger.infos.at(-1)?.fields).toMatchObject({ reason: 'REVOKED' });
    expect(await accept.execute({ actor, delivery: delivery({ actorId: null, event: { kind: 'APP_REVOKED' } }) })).toBe('ACCEPTED');
  });

  it('never logs what a comment says nor who wrote it', async () => {
    await connect();
    await accept.execute({ actor, delivery: delivery({ actorId: APP }) });
    await accept.execute({ actor, delivery: delivery() });

    expect(JSON.stringify([logger.infos, logger.warnings])).not.toMatch(/Secret comment body|grace/);
  });
});
