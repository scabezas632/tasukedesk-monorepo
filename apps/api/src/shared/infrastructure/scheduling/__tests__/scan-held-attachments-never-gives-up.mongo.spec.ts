import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MalwareScannerUnavailable } from '../../../../ticketing/application/ports/malware.scanner.js';
import { scanHeldTaskOf, ScanHeldAttachments } from '../../../../ticketing/application/scan-held-attachments.js';
import { Attachment, AttachmentLimits, ScanStatus } from '../../../../ticketing/domain/attachment.js';
import { ScanHeldAttachmentsTaskHandler } from '../../../../ticketing/infrastructure/attachments/scan-held-attachments.task-handler.js';
import { TenantScopedCollection } from '../../persistence/tenant-scoped-collection.js';
import { TenantContext } from '../../tenancy/tenant-context.js';
import { MongoScheduler } from '../mongo-scheduler.js';
import { ScheduledTaskSchema, ScheduledTaskStatus } from '../scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../scheduled-task.schema.js';
import { ScheduledTaskHandlerRegistry } from '../scheduled-task-handler-registry.js';
import { ScheduledTaskRunner, singleTaskStore } from '../scheduled-task-runner.js';

const HELD = '00000000-0000-7000-8000-0000000000f1';

/** ADR-0193 §3 with the real runner: whatever fails and for how long, the task of an organization with held files is still there when the antivirus is back. */
describe('ticketing.scan-held-attachments through the scheduler runner (ADR-0193 §3)', () => {
  let db: TestDatabase;
  let model: Model<ScheduledTaskDoc>;
  let scheduler: MongoScheduler;
  let attachments: InMemoryAttachmentRepository;
  let runner: ScheduledTaskRunner;
  let fault: Error | undefined;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const tenants = new TenantContext();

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
    for (const level of ['error', 'warn', 'log', 'debug'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    fault = undefined;
    attachments = new InMemoryAttachmentRepository();
    const store = new InMemoryAttachmentStore();
    await store.put({ tenantId: TEST_TENANT_ID, attachmentId: HELD }, [Buffer.from('%PDF-1.7')], { contentType: 'application/pdf' });
    const held = Attachment.received(
      { id: HELD, ticketId: '00000000-0000-7000-8000-0000000000a1', messageId: '00000000-0000-7000-8000-0000000000d1', contactId: '00000000-0000-7000-8000-0000000000c1', filename: 'a.pdf', type: 'pdf', size: 8, sha256: 'f'.repeat(64), scanStatus: ScanStatus.PENDING, receivedAt: clock.now(), derived: false },
      AttachmentLimits.DEFAULTS,
    );
    await attachments.add(expectOk(held));
    const scanner = { scan: () => (fault === undefined ? Promise.resolve(ScanStatus.CLEAN) : Promise.reject(fault)) };
    const registry = new ScheduledTaskHandlerRegistry();
    registry.register(new ScanHeldAttachmentsTaskHandler(new ScanHeldAttachments({ attachments, store, scanner, clock, logger: new FakeAppLogger() })));
    runner = new ScheduledTaskRunner(singleTaskStore(model), registry, tenants, clock, { pollIntervalMs: 10, concurrency: 1, leaseMs: 60_000, heartbeatMs: 60_000, shutdownGraceMs: 5000 }, { workerId: 'worker-1' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const hold = (): Promise<unknown> => tenants.run(TEST_TENANT_ID, () => scheduler.schedule(scanHeldTaskOf(clock.now())));
  const statusOf = async (): Promise<ScanStatus> => (await attachments.findById(HELD)).unwrap().toSnapshot().scanStatus;
  const quarterOfAnHour = async (): Promise<number> => {
    clock.advance({ minutes: 15 });
    return runner.runDue();
  };

  it('waits for an antivirus that is down for hours, as one task, and scans the file within 15 minutes of its return', async () => {
    fault = new MalwareScannerUnavailable();
    await hold();
    for (let run = 0; run < 24; run += 1) {
      expect(await quarterOfAnHour()).toBe(1);
      await hold(); // more mail keeps arriving: the same task
    }
    expect(await statusOf()).toBe(ScanStatus.PENDING);
    fault = undefined;
    expect(await quarterOfAnHour()).toBe(1);
    expect(await statusOf()).toBe(ScanStatus.CLEAN);
    expect((await model.find({}).lean<ScheduledTaskDoc[]>()).map((task) => task.status)).toEqual([ScheduledTaskStatus.PENDING]);
  });

  it('outlives a run that fails again and again for a reason of its own', async () => {
    const list = vi.spyOn(attachments, 'findHeldByScan').mockRejectedValue(new Error('the store is down'));
    await hold();
    for (let run = 0; run < 8; run += 1) expect(await quarterOfAnHour()).toBe(1);
    list.mockRestore();
    expect(await quarterOfAnHour()).toBe(1);
    expect(await statusOf()).toBe(ScanStatus.CLEAN);
  });
});
