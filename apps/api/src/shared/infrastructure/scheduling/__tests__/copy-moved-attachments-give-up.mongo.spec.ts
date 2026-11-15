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
import { CopyMovedAttachments } from '../../../../ticketing/application/copy-moved-attachments.js';
import { COPY_MOVED_ATTACHMENTS_TASK } from '../../../../ticketing/application/move-ticket-to-product.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../../../ticketing/domain/attachment.js';
import { CopyMovedAttachmentsTaskHandler } from '../../../../ticketing/infrastructure/attachments/copy-moved-attachments.task-handler.js';
import { DEFAULT_RETRY_POLICY } from '../../../application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../application/scheduled-task-handler.js';
import { TenantScopedCollection } from '../../persistence/tenant-scoped-collection.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import { TenantContext } from '../../tenancy/tenant-context.js';
import { MongoScheduler } from '../mongo-scheduler.js';
import { ScheduledTaskSchema, ScheduledTaskStatus } from '../scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../scheduled-task.schema.js';
import { ScheduledTaskHandlerRegistry } from '../scheduled-task-handler-registry.js';
import { ScheduledTaskRunner, singleTaskStore } from '../scheduled-task-runner.js';

const ORIGIN = '00000000-0000-7000-8000-0000000000a1';
const MOVED = '00000000-0000-7000-8000-0000000000a2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const SOURCE_MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const COPIED_MESSAGE = '00000000-0000-7000-8000-0000000000d2';
const SOURCE = '00000000-0000-7000-8000-0000000000f1';
const COPY = '00000000-0000-7000-8000-0000000000f2';
const BYTES = Buffer.from('%PDF-1.7 the invoice of October');

/**
 * ADR-0095 §4 with the real runner: the copy task of a moved ticket's files, whose store keeps failing, is retried by its own policy and, on the attempt the
 * runner numbers `maxAttempts` (attempts are 1-based), loses the copy instead of leaving it COPYING. No run comes after it.
 */
describe('ticketing.copy-moved-attachments through the scheduler runner (ADR-0095 §4)', () => {
  let db: TestDatabase;
  let model: Model<ScheduledTaskDoc>;
  let scheduler: MongoScheduler;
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
    clock.advance({ minutes: 10 });
    for (const level of ['error', 'warn', 'log', 'debug'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs the copy at attempts 1 to maxAttempts, tells it only the last one is, and ends with the copy EXPIRED, never COPYING', async () => {
    const attachments = new InMemoryAttachmentRepository();
    const store = new InMemoryAttachmentStore();
    const stored = await store.put({ tenantId: TEST_TENANT_ID, attachmentId: SOURCE }, [BYTES], { contentType: 'application/pdf' });
    const source = expectOk(Attachment.upload({ id: SOURCE, ticketId: ORIGIN, agentId: ADA, filename: 'Factura.pdf', type: 'pdf', size: stored.size, sha256: stored.sha256, scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS));
    expectOk(source.linkTo(SOURCE_MESSAGE, { ticketId: ORIGIN, agentId: ADA }));
    await attachments.add(source);
    await attachments.add(expectOk(Attachment.copyOf(source, { id: COPY, ticketId: MOVED, messageId: COPIED_MESSAGE, copiedAt: clock.now() })));
    vi.spyOn(store, 'put').mockRejectedValue(new Error('store down')); // every copy fails from now on

    const handler = new CopyMovedAttachmentsTaskHandler(new CopyMovedAttachments({ attachments, store, clock, logger: new FakeAppLogger() }));
    const attempts: number[] = [];
    const lastAttempts: boolean[] = [];
    const execute = vi.spyOn(CopyMovedAttachments.prototype, 'execute');
    const registry = new ScheduledTaskHandlerRegistry();
    registry.register({
      type: handler.type,
      retry: handler.retry,
      handle: (run: ScheduledTaskRun) => {
        attempts.push(run.attempt);
        return handler.handle(run);
      },
    });
    const runner = new ScheduledTaskRunner(singleTaskStore(model), registry, tenants, clock, { pollIntervalMs: 10, concurrency: 1, leaseMs: 60_000, heartbeatMs: 60_000, shutdownGraceMs: 5000 }, { workerId: 'worker-1' });
    const payload = { fromTicketId: ORIGIN, toTicketId: MOVED, copies: [{ sourceAttachmentId: SOURCE, attachmentId: COPY, messageId: COPIED_MESSAGE }] };
    const { id } = await tenants.run(TEST_TENANT_ID, () => scheduler.schedule({ type: COPY_MOVED_ATTACHMENTS_TASK, payload, runAt: clock.now() }));

    for (const delay of [...DEFAULT_RETRY_POLICY.delaysMs, 0]) {
      expect(await runner.runDue()).toBe(1);
      expect((await attachments.findById(COPY)).unwrap().toSnapshot().state).toBe(attempts.length < DEFAULT_RETRY_POLICY.maxAttempts ? AttachmentState.COPYING : AttachmentState.EXPIRED);
      clock.advance({ milliseconds: delay });
    }
    for (const call of execute.mock.calls) lastAttempts.push((call[2] as { lastAttempt: boolean }).lastAttempt);
    clock.advance({ minutes: 60 });
    expect(await runner.runDue()).toBe(0); // nothing runs after the last attempt

    expect(attempts).toEqual([1, 2, 3, 4]);
    expect(DEFAULT_RETRY_POLICY.maxAttempts).toBe(4);
    expect(lastAttempts).toEqual([false, false, false, true]);
    expect((await attachments.findById(COPY)).unwrap().toSnapshot().state).toBe(AttachmentState.EXPIRED);
    const doc = await model.findById(toBinary(id)).lean<ScheduledTaskDoc>();
    expect(doc?.status).toBe(ScheduledTaskStatus.COMPLETED);
  });
});
