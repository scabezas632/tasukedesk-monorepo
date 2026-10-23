import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryZendeskImportItemRepository } from '../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { InMemoryZendeskImportRunRepository } from '../../../../test/in-memory/in-memory-zendesk-import-run.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ZENDESK_IMPORT_RUN_FINISHED, ZendeskImportRun } from '../../domain/zendesk-import-run.js';
import { IMPORT_REASON } from '../import-historical-ticket.js';
import {
  CleanUpZendeskImportItems,
  SweepZendeskImportRuns,
  ZENDESK_IMPORT_ITEM_RETENTION_MS,
  ZENDESK_IMPORT_STALE_AFTER_MS,
  ZENDESK_IMPORT_SWEEP_EVERY_MS,
} from '../zendesk-import-housekeeping.js';
import { ZENDESK_IMPORT_RUN_TASK, zendeskImportRunTaskKeyOf, zendeskImportRunTaskOf } from '../zendesk-import-run-task.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [], teamIds: [] };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: IMPORT_REASON };
const MINUTE = 60_000;

/** ADR-0079 §4, §7: the housekeeping of the import: runs nobody drives any more end, and the items of old runs go after 90 days. */
describe('the housekeeping of the Zendesk import', () => {
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let runs: InMemoryZendeskImportRunRepository;
  let items: InMemoryZendeskImportItemRepository;
  let scheduler: InMemoryScheduler;
  let contexts: DefaultDomainContextFactory;
  let logged: Array<[string, Record<string, unknown> | undefined]>;

  const ctx = (actor: ActorRef = system) => contexts.create({ actor });
  const later = (ms: number): void => clock.advance({ milliseconds: ms });
  const stored = async (actor: ActorRef): Promise<string> => {
    const run = expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'START_TIME', startTime: new Date(0) } }, ctx(actor)));
    expectOk(await runs.save(run));
    return run.id;
  };
  const progress = async (runId: string): Promise<void> => {
    const run = (await runs.findById(runId)).unwrap();
    if (run.runState === 'QUEUED') expectOk(run.begin(ctx()));
    else expectOk(run.recordPage({ cursor: 'c', endOfStream: false, collected: 1, leftOut: {} }, clock.now()));
    expectOk(await runs.save(run));
  };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
    ids = new FakeIdGenerator();
    runs = new InMemoryZendeskImportRunRepository();
    items = new InMemoryZendeskImportItemRepository();
    scheduler = new InMemoryScheduler(ids);
    contexts = new DefaultDomainContextFactory(clock, ids);
    logged = [];
  });

  describe('SweepZendeskImportRuns', () => {
    const sweep = () =>
      new SweepZendeskImportRuns({ runs, scheduler, tasks: scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts, logger: { info: (event, fields) => logged.push([event, fields]), warn: () => undefined, error: () => undefined } }).execute({
        tenantId: TEST_TENANT_ID,
      });

    it('stops when the organization has no active run', async () => {
      expect(await sweep()).toEqual({ kind: 'IDLE' });
    });

    it('gives a panel run that lost its task (the runner died on its last attempt) a new first batch, and comes back later', async () => {
      const runId = await stored(admin);
      later(20 * MINUTE);

      expect(await sweep()).toEqual({ kind: 'WATCHING', next: new Date(clock.now().getTime() + ZENDESK_IMPORT_SWEEP_EVERY_MS) });
      expect(scheduler.pending().map((task) => [task.type, task.payload])).toEqual([[ZENDESK_IMPORT_RUN_TASK, { runId }]]);
      expect(logged).toEqual([['zendesk_import_run_rescheduled', { runId }]]);
    });

    it('leaves alone a panel run whose task is still pending or running', async () => {
      const runId = await stored(admin);
      await scheduler.schedule(zendeskImportRunTaskOf(runId, clock.now()));

      expect((await sweep()).kind).toBe('WATCHING');
      expect(scheduler.pending()).toHaveLength(1);
      expect(logged).toEqual([]);
    });

    it('never schedules a batch for a run of the command (it has no task by design) while it progresses', async () => {
      const runId = await stored(system);
      later(ZENDESK_IMPORT_STALE_AFTER_MS - MINUTE);
      await progress(runId);
      later(ZENDESK_IMPORT_STALE_AFTER_MS - MINUTE);

      expect((await sweep()).kind).toBe('WATCHING');
      expect(scheduler.pending()).toEqual([]);
      expect(runs.snapshotOf(runId)?.state).toBe('RUNNING');
    });

    it.each<[string, (key: string) => void]>([
      ['pending, waiting for its turn behind another organization\'s import', () => undefined],
      ['claimed by a runner whose lease is live', (key) => scheduler.claim(key, { leaseLive: true })],
    ])('never abandons a panel run whose task is %s, however long it made no progress', async (_, hold) => {
      const runId = await stored(admin);
      await scheduler.schedule(zendeskImportRunTaskOf(runId, clock.now()));
      hold(zendeskImportRunTaskKeyOf(runId));
      later(ZENDESK_IMPORT_STALE_AFTER_MS + 60 * MINUTE);

      expect((await sweep()).kind).toBe('WATCHING');

      expect(runs.snapshotOf(runId)?.state).toBe('QUEUED');
      expect(scheduler.tasks.filter((task) => task.status !== 'CANCELLED')).toHaveLength(1);
      expect(logged).toEqual([]);
    });

    it('gives a panel run that lost its task a new first batch instead of abandoning it, however long it made no progress', async () => {
      const runId = await stored(admin);
      later(ZENDESK_IMPORT_STALE_AFTER_MS + 60 * MINUTE);

      expect((await sweep()).kind).toBe('WATCHING');

      expect(runs.snapshotOf(runId)?.state).toBe('QUEUED');
      expect(scheduler.pending().map((task) => [task.type, task.payload])).toEqual([[ZENDESK_IMPORT_RUN_TASK, { runId }]]);
      expect(logged).toEqual([['zendesk_import_run_rescheduled', { runId }]]);
    });

    it('fails a run of the command killed hard as ABANDONED once it made no progress for the bounded window', async () => {
      const runId = await stored(system);
      await progress(runId);
      later(ZENDESK_IMPORT_STALE_AFTER_MS);

      expect(await sweep()).toEqual({ kind: 'IDLE' });

      expect(runs.snapshotOf(runId)).toMatchObject({ state: 'FAILED', failureReason: 'ABANDONED' });
      expect(runs.outbox.filter((event) => event.type === ZENDESK_IMPORT_RUN_FINISHED).map((event) => event.payload['reason'])).toEqual(['ABANDONED']);
      expect(scheduler.tasks).toEqual([]);
      expect(logged).toEqual([['zendesk_import_run_abandoned', { runId }]]);
    });
  });

  describe('CleanUpZendeskImportItems', () => {
    const cleanUp = (batch = 100) => new CleanUpZendeskImportItems({ runReader: runs, items, clock, batch }).execute();
    const finished = async (): Promise<string> => {
      const runId = await stored(system);
      const run = (await runs.findById(runId)).unwrap();
      expectOk(run.fail('ZENDESK_UNAVAILABLE', ctx()));
      expectOk(await runs.save(run));
      await items.addCollected(runId, [
        { zendeskId: '1', createdAt: new Date(), zendeskStatus: 'open', onlyIfImported: false },
        { zendeskId: '2', createdAt: new Date(), zendeskStatus: 'open', onlyIfImported: false },
      ]);
      return runId;
    };

    it('deletes the items of runs finished more than 90 days ago and keeps the runs, their counters and younger runs\' items', async () => {
      const old = await finished();
      later(ZENDESK_IMPORT_ITEM_RETENTION_MS - MINUTE);
      const young = await finished();
      later(2 * MINUTE);

      expect(await cleanUp()).toEqual({ deleted: 2, more: false, itemsLeft: true });

      expect(await items.listAfter(old, undefined, 10)).toEqual([]);
      expect(await items.listAfter(young, undefined, 10)).toHaveLength(2);
      expect(runs.snapshotOf(old)?.state).toBe('FAILED');
    });

    it('stops at its batch and says there is more, and says when no item is left at all', async () => {
      await finished();
      later(ZENDESK_IMPORT_ITEM_RETENTION_MS + MINUTE);

      expect(await cleanUp(1)).toEqual({ deleted: 1, more: true, itemsLeft: true });
      expect(await cleanUp(1)).toEqual({ deleted: 1, more: true, itemsLeft: false });
      expect(await cleanUp(1)).toEqual({ deleted: 0, more: false, itemsLeft: false });
    });
  });
});
