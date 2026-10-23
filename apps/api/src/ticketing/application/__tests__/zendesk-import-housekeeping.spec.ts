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
  ZENDESK_IMPORT_SWEEP_TASK,
  zendeskImportSweepTaskOf,
} from '../zendesk-import-housekeeping.js';
import type { ZendeskImportRunRepository } from '../../domain/zendesk-import-run.repository.js';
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
    let watched: string;
    const sweep = (runId: string = watched, store: ZendeskImportRunRepository = runs) =>
      new SweepZendeskImportRuns({ runs: store, scheduler, tasks: scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts, logger: { info: (event, fields) => logged.push([event, fields]), warn: () => undefined, error: () => undefined } }).execute({
        tenantId: TEST_TENANT_ID,
        runId,
      });
    const storedAndWatched = async (actor: ActorRef): Promise<string> => {
      watched = await stored(actor);
      return watched;
    };

    it('stops when its run is gone or no longer active', async () => {
      expect(await sweep('00000000-0000-7000-8000-0000000000ff')).toEqual({ kind: 'IDLE' });
      const runId = await storedAndWatched(system);
      const run = (await runs.findById(runId)).unwrap();
      expectOk(run.fail('ZENDESK_UNAVAILABLE', ctx()));
      expectOk(await runs.save(run));

      expect(await sweep()).toEqual({ kind: 'IDLE' });
    });

    // P4 review: one sweep per organization shared its dedupe key with the next run's; a sweep finishing as IDLE while a new run was queued left that run
    // unwatched. Each run has its own sweep, which watches that run only.
    it('belongs to one run: its own dedupe key, and the active run of another sweep does not keep it going', async () => {
      expect(zendeskImportSweepTaskOf('run-a', clock.now())).toMatchObject({ payload: { runId: 'run-a' }, dedupeKey: `${ZENDESK_IMPORT_SWEEP_TASK}:run-a` });
      expect(zendeskImportSweepTaskOf('run-b', clock.now()).dedupeKey).not.toBe(zendeskImportSweepTaskOf('run-a', clock.now()).dedupeKey);
      await stored(admin);

      expect(await sweep('00000000-0000-7000-8000-0000000000ff')).toEqual({ kind: 'IDLE' });
    });

    it('gives a panel run that lost its task (the runner died on its last attempt) a new first batch, and comes back later', async () => {
      const runId = await storedAndWatched(admin);
      later(20 * MINUTE);

      expect(await sweep()).toEqual({ kind: 'WATCHING', next: new Date(clock.now().getTime() + ZENDESK_IMPORT_SWEEP_EVERY_MS) });
      expect(scheduler.pending().map((task) => [task.type, task.payload])).toEqual([[ZENDESK_IMPORT_RUN_TASK, { runId }]]);
      expect(logged).toEqual([['zendesk_import_run_rescheduled', { runId }]]);
    });

    it('leaves alone a panel run whose task is still pending or running', async () => {
      const runId = await storedAndWatched(admin);
      await scheduler.schedule(zendeskImportRunTaskOf(runId, clock.now()));

      expect((await sweep()).kind).toBe('WATCHING');
      expect(scheduler.pending()).toHaveLength(1);
      expect(logged).toEqual([]);
    });

    it('never schedules a batch for a run of the command (it has no task by design) while it progresses', async () => {
      const runId = await storedAndWatched(system);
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
      const runId = await storedAndWatched(admin);
      await scheduler.schedule(zendeskImportRunTaskOf(runId, clock.now()));
      hold(zendeskImportRunTaskKeyOf(runId));
      later(ZENDESK_IMPORT_STALE_AFTER_MS + 60 * MINUTE);

      expect((await sweep()).kind).toBe('WATCHING');

      expect(runs.snapshotOf(runId)?.state).toBe('QUEUED');
      expect(scheduler.tasks.filter((task) => task.status !== 'CANCELLED')).toHaveLength(1);
      expect(logged).toEqual([]);
    });

    // P4 review: a panel run whose batch keeps dying without failing it got a new batch from every sweep for ever. The batches are bounded: a run that made
    // no progress for the stale window (that many sweeps in a row) is ABANDONED instead.
    it('fails a panel run that lost its task as ABANDONED once it made no progress for the bounded window, instead of rescheduling it for ever', async () => {
      const runId = await storedAndWatched(admin);
      later(ZENDESK_IMPORT_STALE_AFTER_MS - MINUTE);
      expect((await sweep()).kind).toBe('WATCHING');
      expect(scheduler.pending()).toHaveLength(1);
      await scheduler.cancelByKey(zendeskImportRunTaskKeyOf(runId)); // that batch died too
      later(2 * MINUTE);

      expect(await sweep()).toEqual({ kind: 'IDLE' });

      expect(runs.snapshotOf(runId)).toMatchObject({ state: 'FAILED', failureReason: 'ABANDONED' });
      expect(scheduler.pending()).toEqual([]);
      expect(logged).toEqual([
        ['zendesk_import_run_rescheduled', { runId }],
        ['zendesk_import_run_abandoned', { runId }],
      ]);
    });

    // P4 review: the stale write of the ABANDONED end (a batch moved the run between the sweep's read and its write) leaves the run to that batch.
    it('leaves the run alone when a batch moved it between its read and its ABANDONED write, and looks again later', async () => {
      const runId = await storedAndWatched(system);
      later(ZENDESK_IMPORT_STALE_AFTER_MS);
      const racing: ZendeskImportRunRepository = {
        findById: async (id) => {
          const loaded = await runs.findById(id);
          await progress(id);
          return loaded;
        },
        findActive: () => runs.findActive(),
        save: (run) => runs.save(run),
      };

      expect(await sweep(runId, racing)).toEqual({ kind: 'WATCHING', next: new Date(clock.now().getTime() + ZENDESK_IMPORT_SWEEP_EVERY_MS) });

      expect(runs.snapshotOf(runId)?.state).toBe('RUNNING');
      expect(runs.outbox.filter((event) => event.type === ZENDESK_IMPORT_RUN_FINISHED)).toEqual([]);
      expect(logged).toEqual([]);
    });

    it('fails a run of the command killed hard as ABANDONED once it made no progress for the bounded window', async () => {
      const runId = await storedAndWatched(system);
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
