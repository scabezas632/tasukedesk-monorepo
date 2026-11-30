import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryLinearConnectionRepository } from '../../../../../test/fakes/in-memory-linear.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { TenantScopedCollection } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { MongoScheduler } from '../../../../shared/infrastructure/scheduling/mongo-scheduler.js';
import { ScheduledTaskHandlerRegistry } from '../../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { ScheduledTaskRunner, singleTaskStore } from '../../../../shared/infrastructure/scheduling/scheduled-task-runner.js';
import { ScheduledTaskSchema, ScheduledTaskStatus } from '../../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import { AcceptLinearWebhook } from '../../../application/accept-linear-webhook.js';
import type { LinearWebhookDelivery } from '../../../application/linear-webhook-events.js';
import type { LinearWebhookDispatcher, LinearWebhookOutcome } from '../../../application/linear-webhook-router.js';
import { LinearConnection } from '../../../domain/linear-connection.js';
import { LinearWebhookTaskHandler } from '../../messaging/linear-webhook-task.handler.js';
import { LINEAR_WEBHOOK_DELIVERY_MODEL, LinearWebhookDeliverySchema, MongoLinearWebhookDeliveries } from '../mongo-linear-webhook-deliveries.js';
import type { LinearWebhookDeliveryDoc } from '../mongo-linear-webhook-deliveries.js';

const WORKSPACE = 'org-1';
const DELIVERY = '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f';
const delivery: LinearWebhookDelivery = {
  deliveryId: DELIVERY,
  workspaceId: WORKSPACE,
  actorId: 'grace',
  event: { kind: 'ISSUE', action: 'update', issueId: 'i1', teamId: 't1', stateId: 's1', stateType: 'started', previousStateId: null, updatedAt: null, changedAt: null, actor: { kind: 'NONE' } },
};

/**
 * ADR-0124 §7 with the real scheduler and runner: a duplicate of a delivery (Linear's retry) schedules its `linear.process-webhook` task again only while the
 * event is still kept, under the same dedupe key, so it schedules nothing new whatever state the first task is in: pending, running, done or given up. The one
 * exception, on purpose: a task the runner failed without the handler dropping the event (its worker died on the last attempt) is worked again once.
 */
describe('Duplicate Linear webhook deliveries in every state of their task (real scheduler)', () => {
  let db: TestDatabase;
  let tasks: Model<ScheduledTaskDoc>;
  let deliveryDocs: Model<LinearWebhookDeliveryDoc>;
  let accept: AcceptLinearWebhook;
  let runner: ScheduledTaskRunner;
  let outcome: () => Promise<LinearWebhookOutcome>;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const tenants = new TenantContext();

  beforeAll(async () => {
    db = await openTestDatabase();
    tasks = db.connection.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
    await tasks.init();
    deliveryDocs = db.connection.model<LinearWebhookDeliveryDoc>(LINEAR_WEBHOOK_DELIVERY_MODEL, LinearWebhookDeliverySchema);
    await deliveryDocs.init();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await tasks.deleteMany({});
    await deliveryDocs.deleteMany({});
    clock.advance({ minutes: 10 });
    for (const level of ['error', 'warn', 'log', 'debug'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    const scheduler = new MongoScheduler(new TenantScopedCollection(tasks, tenants), clock, new FakeIdGenerator());
    const deliveries = new MongoLinearWebhookDeliveries(new TenantScopedCollection(deliveryDocs, tenants));
    const connections = new InMemoryLinearConnectionRepository();
    const ctx = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const tokens = { accessToken: 'a' as SealedSecret, refreshToken: 'r' as SealedSecret, accessExpiresAt: new Date(clock.now().getTime() + 86_400_000) };
    expectOk(await connections.save(expectOk(LinearConnection.connect({ workspace: { id: WORKSPACE, name: 'Acme', urlKey: 'acme' }, appActorId: 'app', tokens }, ctx))));
    accept = new AcceptLinearWebhook({ connections, deliveries, scheduler, unitOfWork: new MongoTransactionRunner(db.connection), clock, logger: new FakeAppLogger() });
    outcome = () => Promise.resolve({ kind: 'DONE' });
    const router: LinearWebhookDispatcher = { route: () => outcome() };
    const registry = new ScheduledTaskHandlerRegistry();
    registry.register(new LinearWebhookTaskHandler({ deliveries, router, clock, logger: new FakeAppLogger() }));
    runner = new ScheduledTaskRunner(singleTaskStore(tasks), registry, tenants, clock, { pollIntervalMs: 10, concurrency: 1, leaseMs: 60_000, heartbeatMs: 60_000, shutdownGraceMs: 5000 }, { workerId: 'worker-1' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const receive = () => tenants.run(TEST_TENANT_ID, () => accept.execute({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-webhook' }, delivery }));
  const statuses = async (): Promise<string[]> => (await tasks.find({}).lean<ScheduledTaskDoc[]>()).map((task) => task.status);
  const eventKept = async (): Promise<boolean> => (await deliveryDocs.findOne({}).lean<LinearWebhookDeliveryDoc>())?.event != null;

  it('pending: the duplicate finds the key held and schedules nothing new', async () => {
    expect(await receive()).toBe('ACCEPTED');

    expect(await receive()).toBe('DUPLICATE');

    expect(await statuses()).toEqual([ScheduledTaskStatus.PENDING]);
  });

  it('running: the duplicate finds the key held by the claimed task and schedules nothing new', async () => {
    await receive();
    await tasks.updateOne({}, { $set: { status: ScheduledTaskStatus.RUNNING, claimedBy: 'worker-2', leaseUntil: new Date(clock.now().getTime() + 60_000) } });

    expect(await receive()).toBe('DUPLICATE');

    expect(await statuses()).toEqual([ScheduledTaskStatus.RUNNING]);
  });

  it('done: the event was dropped with the work, so the duplicate schedules nothing at all', async () => {
    await receive();
    expect(await runner.runDue()).toBe(1);
    expect(await eventKept()).toBe(false);

    expect(await receive()).toBe('DUPLICATE');

    expect(await statuses()).toEqual([ScheduledTaskStatus.COMPLETED]);
  });

  it('given up after the last attempt: the event was dropped, so the duplicate schedules nothing at all', async () => {
    outcome = () => Promise.resolve({ kind: 'RETRY' });
    await receive();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect(await runner.runDue()).toBe(1);
      clock.advance({ minutes: 180 });
    }
    expect(await runner.runDue()).toBe(0);
    expect(await eventKept()).toBe(false);

    expect(await receive()).toBe('DUPLICATE');

    expect(await statuses()).toEqual([ScheduledTaskStatus.COMPLETED]);
  });

  it('failed for good by the work: the event was dropped first, so the duplicate schedules nothing at all', async () => {
    outcome = () => Promise.reject(new PermanentHandlerError('cannot ever be done', 'TEST'));
    await receive();
    expect(await runner.runDue()).toBe(1);
    expect(await statuses()).toEqual([ScheduledTaskStatus.FAILED]);
    expect(await eventKept()).toBe(false);

    expect(await receive()).toBe('DUPLICATE');

    expect(await statuses()).toEqual([ScheduledTaskStatus.FAILED]);
  });

  it('failed by the runner with the event still kept (a worker died on the last attempt): the duplicate schedules one fresh task, on purpose', async () => {
    await receive();
    await tasks.updateOne({}, { $set: { status: ScheduledTaskStatus.FAILED, finishedAt: clock.now() }, $unset: { dedupeKey: '' } }); // as the runner fails a task
    expect(await eventKept()).toBe(true);

    expect(await receive()).toBe('DUPLICATE');
    expect(await receive()).toBe('DUPLICATE');

    expect((await statuses()).sort()).toEqual([ScheduledTaskStatus.FAILED, ScheduledTaskStatus.PENDING]);
  });
});
