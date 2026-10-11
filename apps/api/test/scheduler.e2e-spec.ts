import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskOutcome } from '../src/shared/application/scheduled-task-handler.js';
import type { Scheduler } from '../src/shared/application/scheduler.js';
import type { UnitOfWork } from '../src/shared/application/unit-of-work.js';
import { MONGO_CONNECTION, UNIT_OF_WORK } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { ScheduledTaskStatus } from '../src/shared/infrastructure/scheduling/scheduled-task.schema.js';
import type { ScheduledTaskHandlerRegistry } from '../src/shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SchedulingModule } from '../src/shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { Err, Ok } from '../src/shared/kernel/result.js';
import type { TenantId } from '../src/shared/kernel/tenant-id.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/** "It runs", not "it runs fast": the timeout only ends a hang (see eventing.e2e-spec). */
const RUNS = { timeout: 20_000, interval: 25 } as const;

const runs: Array<{ id: string; tenantId: TenantId }> = [];

/** What a context does: register the handler of its task type from its `onModuleInit`. */
@Injectable()
class PingRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly registry: ScheduledTaskHandlerRegistry,
    @Inject(TENANT_CONTEXT) private readonly tenants: TenantContext,
  ) {}
  onModuleInit(): void {
    this.registry.register({ type: 'test.ping', handle: (run) => Promise.resolve(void runs.push({ id: run.id, tenantId: this.tenants.current() })).then(() => TaskOutcome.completed()) });
  }
}

@Module({ imports: [SchedulingModule], providers: [PingRegistration] })
class PingModule {}

/** The scheduler through the real AppModule (ADR-0006): it runs inside the API process by default (ADR-0031, light profile). */
describe('scheduler end to end', () => {
  let testApp: TestApp;
  let scheduler: Scheduler;
  let uow: UnitOfWork;
  let connection: Connection;
  const tasks = () => connection.collection('scheduled_tasks');
  const inAnHour = () => new Date(Date.now() + 3_600_000);

  beforeAll(async () => {
    testApp = await createTestApp({ imports: [PingModule], scheduler: { pollIntervalMs: 100 } });
    scheduler = testApp.get<Scheduler>(SCHEDULER);
    uow = testApp.get<UnitOfWork>(UNIT_OF_WORK);
    connection = testApp.app.get<Connection>(MONGO_CONNECTION, { strict: false });
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    runs.length = 0;
    await tasks().deleteMany({});
  });

  it('runs a due task by itself, inside the tenant that scheduled it', async () => {
    const { id } = await scheduler.schedule({ type: 'test.ping', payload: {}, runAt: new Date() });

    await vi.waitFor(async () => expect((await tasks().findOne({ _id: toBinary(id) }))?.['status']).toBe(ScheduledTaskStatus.COMPLETED), RUNS);
    expect(runs).toEqual([{ id, tenantId: TEST_TENANT_ID }]);
  });

  it('commits a task with the unit of work that scheduled it, and drops it with one that rolled back', async () => {
    await uow.run(async () => {
      await scheduler.schedule({ type: 'test.ping', payload: {}, runAt: inAnHour(), dedupeKey: 'rolled-back' });
      return Err('rejected');
    });
    await uow.run(async () => Ok(await scheduler.schedule({ type: 'test.ping', payload: {}, runAt: inAnHour(), dedupeKey: 'committed' })));

    expect((await tasks().find({}).toArray()).map((doc): unknown => doc['dedupeKey'])).toEqual(['committed']);
  });
});
