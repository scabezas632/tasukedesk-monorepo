import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryCustomFieldUnificationAutomations, InMemoryCustomFieldUnificationTickets } from '../../../../../test/in-memory/in-memory-custom-field-unification-stores.js';
import { InMemoryCustomFieldUnificationRepository } from '../../../../../test/in-memory/in-memory-custom-field-unification.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { RunCustomFieldUnification, unifyCustomFieldTaskOf } from '../../../../products/application/custom-field-unification-run.js';
import { CustomFieldCatalog } from '../../../../products/domain/custom-field-catalog.js';
import { CustomFieldUnification } from '../../../../products/domain/custom-field-unification.js';
import { OrganizationCustomFieldCatalog } from '../../../../products/domain/organization-custom-field-catalog.js';
import { UnifyCustomFieldTaskHandler } from '../../../../products/infrastructure/unification/unify-custom-field.task-handler.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import { TenantScopedCollection } from '../../persistence/tenant-scoped-collection.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import { TenantContext } from '../../tenancy/tenant-context.js';
import { MongoScheduler } from '../mongo-scheduler.js';
import { ScheduledTaskSchema, ScheduledTaskStatus } from '../scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../scheduled-task.schema.js';
import { ScheduledTaskHandlerRegistry } from '../scheduled-task-handler-registry.js';
import { ScheduledTaskRunner, singleTaskStore } from '../scheduled-task-runner.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/** ADR-0120 §5 «Unificar» with the real runner: claimed with a lease, rescheduled while work remains, retried after a failed run, resumed where it stopped. */
describe('products.unify-custom-field through the scheduler runner (ADR-0120 §5)', () => {
  let db: TestDatabase;
  let model: Model<ScheduledTaskDoc>;
  let scheduler: MongoScheduler;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const tenants = new TenantContext();
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
    await model.init();
    scheduler = new MongoScheduler(new TenantScopedCollection(model, tenants), clock, new FakeIdGenerator());
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    clock.advance({ minutes: 10 });
    for (const level of ['error', 'warn', 'log', 'debug'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function aWorld() {
    const unifications = new InMemoryCustomFieldUnificationRepository();
    const catalogs = new InMemoryCustomFieldCatalogRepository();
    const organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    const tickets = new InMemoryCustomFieldUnificationTickets();
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const orgPlan = expectOk(organization.addField({ key: 'plan', label: 'Plan', type: 'TEXT' }, ctx()));
    expectOk(await organizations.save(organization));
    const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
    const local = expectOk(catalog.addField({ key: 'plan', label: 'Plan', type: 'TEXT' }, ctx()));
    expectOk(catalog.startUnification(local, organization.field(orgPlan) as never, ctx()));
    expectOk(await catalogs.save(catalog));
    for (let i = 0; i < 6; i += 1) tickets.hold(`t-${i}`, [{ fieldId: local, key: 'plan', value: 'x' }]);
    const unification = CustomFieldUnification.start({ productId: PRODUCT, localFieldId: local, organizationFieldId: orgPlan, key: 'plan', tickets: 6 }, ctx());
    expectOk(await unifications.save(unification));
    const run = new RunCustomFieldUnification({
      unifications, catalogs, organizations, trees: new InMemoryTopicTreeRepository(), tickets, automations: new InMemoryCustomFieldUnificationAutomations(),
      unitOfWork: new InMemoryUnitOfWork(), contexts, logger: new FakeAppLogger(), batchSize: 2, batchesPerRun: 2,
    });
    const handler = new UnifyCustomFieldTaskHandler(run, clock);
    const registry = new ScheduledTaskHandlerRegistry();
    registry.register(handler);
    const runner = new ScheduledTaskRunner(singleTaskStore(model), registry, tenants, clock, { pollIntervalMs: 10, concurrency: 1, leaseMs: 60_000, heartbeatMs: 60_000, shutdownGraceMs: 5000 }, { workerId: 'worker-1' });
    return { unifications, tickets, runner, handler, unificationId: unification.id, local };
  }
  const statusOf = async (id: string) => (await model.findById(toBinary(id)).lean<ScheduledTaskDoc>())?.status;

  it('keeps one task per unification and runs it, a share of batches per run, until it completes', async () => {
    const world = await aWorld();
    const first = await tenants.run(TEST_TENANT_ID, () => scheduler.schedule(unifyCustomFieldTaskOf(world.unificationId, clock.now())));
    const again = await tenants.run(TEST_TENANT_ID, () => scheduler.schedule(unifyCustomFieldTaskOf(world.unificationId, clock.now())));
    expect(again).toEqual({ id: first.id, created: false });
    const handled = vi.spyOn(world.handler, 'handle');
    for (let polls = 0; polls < 10 && (await statusOf(first.id)) !== ScheduledTaskStatus.COMPLETED; polls += 1) await world.runner.runDue();
    expect(await statusOf(first.id)).toBe(ScheduledTaskStatus.COMPLETED);
    expect(handled).toHaveBeenCalledTimes(3); // 2 + 2 batches, then 2 + switch, then the last pass and the completion
    expect(await Promise.all(handled.mock.results.map((r) => r.value as Promise<unknown>))).toEqual([{ kind: 'RESCHEDULED', runAt: clock.now() }, { kind: 'RESCHEDULED', runAt: clock.now() }, { kind: 'COMPLETED' }]);
    expect(await tenants.run(TEST_TENANT_ID, async () => (await world.unifications.findById(world.unificationId)).unwrap().toSnapshot())).toMatchObject({ status: 'COMPLETED', rewritten: { tickets: 6 } });
  });

  it('retries a run that failed mid-way with the policy of the type, and the next run resumes from what was stored', async () => {
    const world = await aWorld();
    const { id } = await tenants.run(TEST_TENANT_ID, () => scheduler.schedule(unifyCustomFieldTaskOf(world.unificationId, clock.now())));
    let calls = 0;
    world.tickets.beforeBatch = () => {
      calls += 1;
      if (calls === 2) throw new Error('store down'); // the second batch of the first run fails: the first one stays done
    };
    await world.runner.runDue();
    const failed = await model.findById(toBinary(id)).lean<ScheduledTaskDoc>();
    expect(failed).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 1, lastError: { name: 'Error' } });
    expect(await world.tickets.countHolding(world.local)).toBe(4);
    expect(await world.runner.runDue()).toBe(0); // not before the policy's delay
    clock.advance({ milliseconds: world.handler.retry.delaysMs[0] ?? 0 });
    for (let runs = 0; runs < 5 && (await statusOf(id)) !== ScheduledTaskStatus.COMPLETED; runs += 1) await world.runner.runDue();
    expect(await statusOf(id)).toBe(ScheduledTaskStatus.COMPLETED);
    expect(await tenants.run(TEST_TENANT_ID, async () => (await world.unifications.findById(world.unificationId)).unwrap().toSnapshot().rewritten.tickets)).toBe(6);
  });
});
