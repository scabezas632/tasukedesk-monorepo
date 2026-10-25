import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryZendeskImportRunRepository } from '../../../../test/in-memory/in-memory-zendesk-import-run.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ZENDESK_IMPORT_RUN_STARTED } from '../../domain/zendesk-import-run.js';
import { InvalidZendeskImportRunError, ZendeskImportRunAlreadyActiveError } from '../../domain/zendesk-import.errors.js';
import { IMPORT_REASON } from '../import-historical-ticket.js';
import { QueueZendeskImportRun } from '../queue-zendesk-import-run.js';
import { ZENDESK_IMPORT_CLEANUP_TASK, ZENDESK_IMPORT_SWEEP_TASK } from '../zendesk-import-housekeeping.js';
import type { QueueZendeskImportRunCommand } from '../queue-zendesk-import-run.js';

const SYSTEM = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: IMPORT_REASON } as const;

/** ADR-0079 §4: the `import zendesk` command queues a run of the engine as the SYSTEM actor, one active run per organization. */
describe('QueueZendeskImportRun', () => {
  let runs: InMemoryZendeskImportRunRepository;
  let useCase: QueueZendeskImportRun;
  let scheduler: InMemoryScheduler;

  const command = (overrides: Partial<QueueZendeskImportRunCommand> = {}): QueueZendeskImportRunCommand => ({
    actor: SYSTEM,
    dryRun: false,
    includeClosed: true,
    start: { kind: 'START_TIME', startTime: new Date('2026-01-01T00:00:00Z') },
    correlationId: 'corr-1',
    ...overrides,
  });

  beforeEach(() => {
    runs = new InMemoryZendeskImportRunRepository();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    useCase = new QueueZendeskImportRun(runs, scheduler, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-23T12:00:00Z')), new FakeIdGenerator()));
  });

  it('stores a queued run started by the system, with its options and start, and records that it started', async () => {
    const { runId } = expectOk(await useCase.execute(command({ dryRun: true, start: { kind: 'CURSOR', cursor: 'c1' } })));

    expect(runs.snapshotOf(runId)).toMatchObject({ state: 'QUEUED', phase: 'COLLECTING', dryRun: true, includeClosed: true, start: { kind: 'CURSOR', cursor: 'c1' }, startedBy: { kind: 'SYSTEM' } });
    expect(runs.outbox.map((event) => [event.type, event.correlationId])).toEqual([[ZENDESK_IMPORT_RUN_STARTED, 'corr-1']]);
  });

  it('refuses a created-since cutoff in the future, then keeps the one the command gives', async () => {
    const error = expectErr(await useCase.execute(command({ createdSince: new Date('2027-01-01T00:00:00Z') })), InvalidZendeskImportRunError);
    expect(error.problemField).toEqual({ field: 'createdSince', reason: 'IN_THE_FUTURE' });
    expect(runs.outbox).toEqual([]);

    const cutoff = new Date('2026-01-01T00:00:00Z');
    const { runId } = expectOk(await useCase.execute(command({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff })));
    expect(runs.snapshotOf(runId)?.createdSince).toEqual(cutoff);
  });

  it('schedules no batch (the command drives it) but the sweep that ends it if the command dies, and the cleanup of its items', async () => {
    const { runId } = expectOk(await useCase.execute(command()));

    expect(scheduler.pending().map((task) => [task.type, task.payload])).toEqual([
      [ZENDESK_IMPORT_SWEEP_TASK, { runId }],
      [ZENDESK_IMPORT_CLEANUP_TASK, {}],
    ]);
  });

  it('refuses a second run while the organization has one queued or running, and stores nothing', async () => {
    expectOk(await useCase.execute(command()));

    expectErr(await useCase.execute(command({ dryRun: true })), ZendeskImportRunAlreadyActiveError);
    expect(runs.outbox).toHaveLength(1);
  });

  it('refuses a start the model does not accept', async () => {
    expectErr(await useCase.execute(command({ start: { kind: 'CURSOR', cursor: ' ' } })), InvalidZendeskImportRunError);
    expect(runs.outbox).toEqual([]);
  });
});
