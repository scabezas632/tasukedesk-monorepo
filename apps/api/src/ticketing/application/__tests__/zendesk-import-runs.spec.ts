import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryZendeskImportConnectionRepository } from '../../../../test/in-memory/in-memory-zendesk-import-connection.repository.js';
import { InMemoryZendeskImportItemRepository } from '../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { InMemoryZendeskImportRunRepository } from '../../../../test/in-memory/in-memory-zendesk-import-run.repository.js';
import { InMemoryZendeskImportSetupRepository } from '../../../../test/in-memory/in-memory-zendesk-import-setup.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { ZENDESK_IMPORT_DISCONNECTED, ZendeskImportConnection } from '../../domain/zendesk-import-connection.js';
import { ZENDESK_IMPORT_RUN_STARTED, ZendeskImportRun } from '../../domain/zendesk-import-run.js';
import { ZENDESK_IMPORT_FINISHED, ZendeskImportSetup } from '../../domain/zendesk-import-setup.js';
import type { ZendeskImportMapping } from '../../domain/zendesk-import-setup.js';
import {
  InvalidZendeskImportRunError,
  ZendeskImportFinishedError,
  ZendeskImportRunAlreadyActiveError,
  ZendeskImportRunNotFoundError,
  ZendeskImportRunStateError,
  ZendeskImportSetupIncompleteError,
  ZendeskImportSetupRefusedError,
  ZendeskNotConnectedError,
} from '../../domain/zendesk-import.errors.js';
import { ZENDESK_IMPORT_CLEANUP_EVERY_MS, ZENDESK_IMPORT_CLEANUP_TASK, ZENDESK_IMPORT_SWEEP_EVERY_MS, ZENDESK_IMPORT_SWEEP_TASK } from '../zendesk-import-housekeeping.js';
import { ZENDESK_IMPORT_RUN_TASK } from '../zendesk-import-run-task.js';
import {
  FinishZendeskImport,
  GetCurrentZendeskImportRun,
  GetZendeskImportRun,
  ListZendeskImportItems,
  ListZendeskImportRuns,
  OpenZendeskImportReport,
  RequestZendeskImportRunCancel,
  StartZendeskImportRun,
} from '../zendesk-import-runs.js';
import type { ZendeskImportRunsDeps } from '../zendesk-import-runs.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-0000000000e2', tenantAdmin: false, memberships: [{ productId: '0192f0a0-0000-7000-8000-000000000001', role: 'PRODUCT_ADMIN' }] };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' };
const PRODUCT = '0192f0a0-0000-7000-8000-000000000001';
const MAILBOX = 'support@acme.example';
const MAPPING: ZendeskImportMapping = { brands: { '3601': { productId: PRODUCT, mailboxAddress: MAILBOX } }, groups: {}, customStatuses: {}, priorities: {} };

/** ADR-0079 §4-7: the organization administrator starts, follows, cancels and reports the runs of the import, and finishes the migration. */
describe('the runs of the Zendesk import', () => {
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let runs: InMemoryZendeskImportRunRepository;
  let items: InMemoryZendeskImportItemRepository;
  let setups: InMemoryZendeskImportSetupRepository;
  let connections: InMemoryZendeskImportConnectionRepository;
  let scheduler: InMemoryScheduler;
  let mailboxConnected: boolean;
  let deps: ZendeskImportRunsDeps;

  const ctx = (actor: ActorRef = admin) => deps.contexts.create({ actor });
  const start = (overrides: Partial<Parameters<StartZendeskImportRun['execute']>[0]> = {}) => new StartZendeskImportRun(deps).execute({ actor: admin, dryRun: false, ...overrides });
  const connect = async (): Promise<void> => {
    expectOk(await connections.save(expectOk(ZendeskImportConnection.connect({ subdomain: 'acme', email: 'admin@acme.example', token: 'sealed' as SealedSecret, requestsPerMinute: undefined, testedAt: clock.now() }, ctx()))));
  };
  const setUp = async (mapping: ZendeskImportMapping = MAPPING): Promise<void> => {
    expectOk(await setups.save(expectOk(ZendeskImportSetup.define(mapping, 'EDITOR', ctx()))));
  };
  /** Moves a stored run to its end, as the batches would. */
  const finishRun = async (runId: string, end: 'COMPLETED' | 'FAILED', cursor: string | null = 'c-9'): Promise<void> => {
    const run = (await runs.findById(runId)).unwrap();
    expectOk(run.begin(ctx(system)));
    if (end === 'COMPLETED') {
      expectOk(run.recordPage({ cursor, endOfStream: true, collected: 0, leftOut: {} }, clock.now()));
      expectOk(run.complete(ctx(system)));
    } else expectOk(run.fail('ZENDESK_UNAVAILABLE', ctx(system)));
    expectOk(await runs.save(run));
  };

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
    ids = new FakeIdGenerator();
    runs = new InMemoryZendeskImportRunRepository();
    items = new InMemoryZendeskImportItemRepository();
    setups = new InMemoryZendeskImportSetupRepository();
    connections = new InMemoryZendeskImportConnectionRepository();
    scheduler = new InMemoryScheduler(ids);
    mailboxConnected = true;
    deps = {
      runs,
      runReader: runs,
      items,
      setups,
      connections,
      scheduler,
      products: { intakeFor: (productId) => Promise.resolve(productId === PRODUCT ? Some({ productId, prefix: 'IBU', ownerTeamId: PRODUCT, statusId: PRODUCT, workflowVersion: 1 }) : None) },
      teams: { isTeamOf: () => Promise.resolve(true) },
      mailboxes: { isConnectedMailboxOf: () => Promise.resolve(mailboxConnected) },
      statuses: { categoryOf: () => Promise.resolve(None) },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, ids),
    };
    await connect();
    await setUp();
  });

  describe('StartZendeskImportRun', () => {
    it('queues a run started by the administrator from the beginning, closed tickets off, and schedules its first batch with it', async () => {
      const started = expectOk(await start({ dryRun: true, correlationId: 'corr-1' }));

      expect(started.resumedFromRunId).toBeNull();
      expect(started.run).toMatchObject({ state: 'QUEUED', dryRun: true, includeClosed: false, start: { kind: 'START_TIME', startTime: new Date(0) }, startedBy: { kind: 'AGENT', agentId: admin.type === 'AGENT' ? admin.agentId : '' } });
      expect(scheduler.pending().map((task) => [task.type, task.payload, task.runAt])).toEqual([
        [ZENDESK_IMPORT_RUN_TASK, { runId: started.run.id }, clock.now()],
        [ZENDESK_IMPORT_SWEEP_TASK, { runId: started.run.id }, new Date(clock.now().getTime() + ZENDESK_IMPORT_SWEEP_EVERY_MS)],
        [ZENDESK_IMPORT_CLEANUP_TASK, {}, new Date(clock.now().getTime() + ZENDESK_IMPORT_CLEANUP_EVERY_MS)],
      ]);
      expect(runs.outbox.map((event) => [event.type, event.payload['startedBy'], event.correlationId])).toEqual([[ZENDESK_IMPORT_RUN_STARTED, 'AGENT', 'corr-1']]);
      expect(started.run).not.toHaveProperty('cursor');
    });

    it('takes «incluir cerrados» when asked (an advanced option, off by default)', async () => {
      expect(expectOk(await start({ includeClosed: true })).run.includeClosed).toBe(true);
    });

    it('resumes an import from the cursor of the last complete import (the cutover, ADR-0079 §6), and says which', async () => {
      const first = expectOk(await start()).run.id;
      await finishRun(first, 'COMPLETED', 'c-9');
      const preview = expectOk(await start({ dryRun: true })).run.id;
      await finishRun(preview, 'COMPLETED', 'c-10');

      const cutover = expectOk(await start());

      expect(cutover.resumedFromRunId).toBe(first);
      expect(cutover.run.start).toEqual({ kind: 'CURSOR' });
      expect(runs.snapshotOf(cutover.run.id)?.start).toEqual({ kind: 'CURSOR', cursor: 'c-9' });
    });

    it('starts a first import at its created-since cutoff and keeps the cutoff on the run', async () => {
      const cutoff = new Date('2025-06-01T00:00:00.000Z');

      const started = expectOk(await start({ createdSince: cutoff }));

      expect(started.resumedFromRunId).toBeNull();
      expect(started.run).toMatchObject({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
      expect(runs.snapshotOf(started.run.id)?.createdSince).toEqual(cutoff);
    });

    it('starts a preview at its created-since cutoff too', async () => {
      const cutoff = new Date('2025-06-01T00:00:00.000Z');
      expect(expectOk(await start({ dryRun: true, createdSince: cutoff })).run).toMatchObject({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
    });

    it('answers no cutoff on a run started without one', async () => {
      expect(expectOk(await start()).run.createdSince).toBeNull();
    });

    it.each([
      ['asked for no cutoff', undefined],
      ['asked for the same cutoff again', new Date('2025-06-01T00:00:00.000Z')],
    ])('resumes a cutover pass with the cutoff of the import it resumes when %s', async (_, asked) => {
      const cutoff = new Date('2025-06-01T00:00:00.000Z');
      const first = expectOk(await start({ createdSince: cutoff })).run.id;
      await finishRun(first, 'COMPLETED', 'c-9');

      const cutover = expectOk(await start(asked === undefined ? {} : { createdSince: asked }));

      expect(cutover.resumedFromRunId).toBe(first);
      expect(cutover.run.createdSince).toEqual(cutoff);
      expect(runs.snapshotOf(cutover.run.id)).toMatchObject({ start: { kind: 'CURSOR', cursor: 'c-9' }, createdSince: cutoff });
    });

    it.each([
      ['another cutoff than the import it resumes', new Date('2025-06-01T00:00:00.000Z'), new Date('2025-07-01T00:00:00.000Z')],
      ['a cutoff when the import it resumes had none', undefined, new Date('2025-07-01T00:00:00.000Z')],
    ])('refuses a cutover pass asked for %s, and writes nothing', async (_, before, asked) => {
      const first = expectOk(await start(before === undefined ? {} : { createdSince: before })).run.id;
      await finishRun(first, 'COMPLETED', 'c-9');
      const queuedBefore = scheduler.pending().length;

      const error = expectErr(await start({ createdSince: asked }), InvalidZendeskImportRunError);

      expect(error.problemField).toEqual({ field: 'createdSince', reason: 'DIFFERS_FROM_RESUMED_RUN' });
      expect((await runs.latest()).unwrap().id).toBe(first);
      expect(scheduler.pending()).toHaveLength(queuedBefore);
    });

    it('refuses a created-since cutoff in the future, and writes nothing', async () => {
      const error = expectErr(await start({ createdSince: new Date(clock.now().getTime() + 60_000) }), InvalidZendeskImportRunError);

      expect(error.problemField).toEqual({ field: 'createdSince', reason: 'IN_THE_FUTURE' });
      expect(await runs.latest()).toEqual(None);
      expect(scheduler.pending()).toEqual([]);
    });

    // P4 review: the cursor of a pass without closed tickets skips the closed ones before it, so a pass with them must not resume from it (and back).
    it.each([
      ['with closed tickets after one without', false, true],
      ['without closed tickets after one with', true, false],
    ])('starts an import %s from the beginning, and resumes only from the last complete import with the same option', async (_, before, after) => {
      const first = expectOk(await start({ includeClosed: before })).run.id;
      await finishRun(first, 'COMPLETED', 'c-9');

      const other = expectOk(await start({ includeClosed: after }));
      expect(other.resumedFromRunId).toBeNull();
      expect(other.run.start).toEqual({ kind: 'START_TIME', startTime: new Date(0) });
      await finishRun(other.run.id, 'COMPLETED', 'c-20');

      const again = expectOk(await start({ includeClosed: before }));
      expect(again.resumedFromRunId).toBe(first);
      expect(runs.snapshotOf(again.run.id)?.start).toEqual({ kind: 'CURSOR', cursor: 'c-9' });
    });

    // P4 review: the checks run before the unit of work; «Terminar migración» may commit in between. The unit of work checks again, so no run is queued on a
    // finished migration.
    it('refuses a run when the migration finished between its checks and its write, and writes nothing', async () => {
      const inner = new InMemoryUnitOfWork();
      deps = {
        ...deps,
        unitOfWork: {
          run: async (work) => {
            const connection = (await connections.find()).unwrap();
            connection.disconnect(ctx());
            expectOk(await connections.save(connection));
            const setup = (await setups.find()).unwrap();
            setup.finish(ctx());
            expectOk(await setups.save(setup));
            return inner.run(work);
          },
          afterCommit: (callback) => inner.afterCommit(callback),
        },
      };

      expectErr(await start(), ZendeskNotConnectedError);
      expect(await runs.latest()).toEqual(None);
      expect(scheduler.pending()).toEqual([]);
    });

    it('starts a preview from the beginning even after a complete import', async () => {
      const first = expectOk(await start()).run.id;
      await finishRun(first, 'COMPLETED');

      expect(expectOk(await start({ dryRun: true })).run.start).toEqual({ kind: 'START_TIME', startTime: new Date(0) });
    });

    it('refuses a second run while one is active, and schedules nothing more', async () => {
      expectOk(await start());

      expectErr(await start({ dryRun: true }), ZendeskImportRunAlreadyActiveError);
      expect(scheduler.pending().filter((task) => task.type === ZENDESK_IMPORT_RUN_TASK)).toHaveLength(1);
    });

    it('refuses without a connection', async () => {
      const connection = (await connections.find()).unwrap();
      connection.disconnect(ctx());
      expectOk(await connections.save(connection));

      expectErr(await start(), ZendeskNotConnectedError);
    });

    it.each([
      ['without a setup', null],
      ['with a setup without a brand', { ...MAPPING, brands: {} }],
    ] as const)('refuses %s', async (_, mapping) => {
      setups = new InMemoryZendeskImportSetupRepository();
      deps = { ...deps, setups };
      if (mapping !== null) await setUp(mapping);

      expectErr(await start(), ZendeskImportSetupIncompleteError);
    });

    it('refuses a setup Tasuke no longer accepts (its mailbox was disconnected), and writes nothing', async () => {
      mailboxConnected = false;

      expectErr(await start(), ZendeskImportSetupRefusedError);
      expect(scheduler.pending()).toEqual([]);
      expect(runs.outbox).toEqual([]);
    });

    it.each([
      ['a product administrator', productAdmin],
      ['the system', system],
    ])('answers 403 to %s', async (_, actor) => {
      expectErr(await start({ actor }), InsufficientRoleError);
    });
  });

  describe('following and cancelling a run', () => {
    it('answers the active run, else the newest one, else null', async () => {
      expect(expectOk(await new GetCurrentZendeskImportRun(deps).execute({ actor: admin }))).toBeNull();
      const first = expectOk(await start()).run.id;
      expect(expectOk(await new GetCurrentZendeskImportRun(deps).execute({ actor: admin }))?.id).toBe(first);
      await finishRun(first, 'FAILED');

      expect(expectOk(await new GetCurrentZendeskImportRun(deps).execute({ actor: admin }))).toMatchObject({ id: first, state: 'FAILED', failureReason: 'ZENDESK_UNAVAILABLE' });
      expect(expectOk(await new GetZendeskImportRun(deps).execute({ actor: admin, runId: first.toUpperCase() })).id).toBe(first);
      expectErr(await new GetZendeskImportRun(deps).execute({ actor: admin, runId: 'not-an-id' }), ZendeskImportRunNotFoundError);
    });

    it('asks an active run to cancel once (the next batch closes it), and refuses a finished or unknown one', async () => {
      const runId = expectOk(await start()).run.id;
      const cancel = new RequestZendeskImportRunCancel(deps);

      expect(expectOk(await cancel.execute({ actor: admin, runId })).cancelRequested).toBe(true);
      expectOk(await cancel.execute({ actor: admin, runId }));
      expect(runs.snapshotOf(runId)?.cancelRequested).toBe(true);
      await finishRun(runId, 'FAILED');
      expectErr(await cancel.execute({ actor: admin, runId }), ZendeskImportRunStateError);
      expectErr(await cancel.execute({ actor: admin, runId: '00000000-0000-7000-8000-00000000ffff' }), ZendeskImportRunNotFoundError);
      expectErr(await cancel.execute({ actor: productAdmin, runId }), InsufficientRoleError);
    });

    it('lists the runs newest first a page at a time, and refuses a page that cannot exist', async () => {
      const first = expectOk(await start()).run.id;
      await finishRun(first, 'FAILED');
      const second = expectOk(await start()).run.id;
      const list = new ListZendeskImportRuns(deps);

      const page = expectOk(await list.execute({ actor: admin, limit: 1 }));
      expect(page.items.map((run) => run.id)).toEqual([second]);
      expect(expectOk(await list.execute({ actor: admin, limit: 1, cursor: page.nextCursor ?? '' })).items.map((run) => run.id)).toEqual([first]);
      expectErr(await list.execute({ actor: admin, limit: 0 }), InvalidListQueryError);
      expectErr(await list.execute({ actor: admin, cursor: '!!' }), InvalidListQueryError);
    });
  });

  describe('the items and the report of a run', () => {
    let runId: string;

    beforeEach(async () => {
      runId = expectOk(await start()).run.id;
      await items.addCollected(runId, [
        { zendeskId: '2', createdAt: new Date('2026-09-02T00:00:00Z'), zendeskStatus: 'open', onlyIfImported: false },
        { zendeskId: '1', createdAt: new Date('2026-09-01T00:00:00Z'), zendeskStatus: 'open', onlyIfImported: false },
        { zendeskId: '3', createdAt: new Date('2026-09-03T00:00:00Z'), zendeskStatus: 'deleted', onlyIfImported: false, leftOut: 'deleted' },
      ]);
      await items.recordResult(runId, '1', { outcome: 'imported', number: 'IBU-1', comments: 2, attachmentsSkipped: [{ commentId: '50', fileName: 'invoice.png', reason: 'too_large' }] });
    });

    it('lists the items in the order of the import with their facts, filtered by outcome and reason, a page at a time', async () => {
      const list = new ListZendeskImportItems(deps);

      const page = expectOk(await list.execute({ actor: admin, runId, limit: 2 }));
      expect(page.items).toEqual([
        { zendeskId: '1', outcome: 'imported', number: 'IBU-1', comments: 2, attachmentsSkipped: [{ commentId: '50', fileName: 'invoice.png', reason: 'too_large' }] },
        { zendeskId: '2', outcome: 'pending', attachmentsSkipped: [] },
      ]);
      expect(expectOk(await list.execute({ actor: admin, runId, cursor: page.nextCursor ?? '' })).items.map((item) => item.zendeskId)).toEqual(['3']);
      expect(expectOk(await list.execute({ actor: admin, runId, outcome: 'left_out', reason: 'deleted' })).items.map((item) => item.zendeskId)).toEqual(['3']);
      expect(expectOk(await list.execute({ actor: admin, runId, outcome: 'left_out', reason: 'unmapped_brand' })).items).toEqual([]);
      expectErr(await list.execute({ actor: admin, runId, cursor: 'eyJ4IjoxfQ' }), InvalidListQueryError);
      expectErr(await list.execute({ actor: admin, runId: '00000000-0000-7000-8000-00000000ffff' }), ZendeskImportRunNotFoundError);
    });

    it('opens the report of a run: the run and its items a page at a time', async () => {
      const report = expectOk(await new OpenZendeskImportReport(deps).execute({ actor: admin, runId }));

      expect(report.run.id).toBe(runId);
      const seen: string[] = [];
      for await (const page of report.pages(2)) seen.push(...page.map((item) => item.zendeskId));
      expect(seen).toEqual(['1', '2', '3']);
      expectErr(await new OpenZendeskImportReport(deps).execute({ actor: productAdmin, runId }), InsufficientRoleError);
    });
  });

  describe('FinishZendeskImport (ADR-0079 §7)', () => {
    it('refuses while a run is active', async () => {
      expectOk(await start());

      expectErr(await new FinishZendeskImport(deps).execute({ actor: admin }), ZendeskImportRunAlreadyActiveError);
      expect((await connections.find()).unwrap().isConnected).toBe(true);
    });

    // P4 review: a run queued after the first check but before the unit of work must stop the finish, which would otherwise delete the token under it.
    it('refuses when a run was started between its first check and its unit of work, and keeps the connection', async () => {
      const inner = new InMemoryUnitOfWork();
      deps = {
        ...deps,
        unitOfWork: {
          run: async (work) => {
            const run = expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'START_TIME', startTime: new Date(0) } }, ctx()));
            expectOk(await runs.save(run));
            return inner.run(work);
          },
          afterCommit: (callback) => inner.afterCommit(callback),
        },
      };

      expectErr(await new FinishZendeskImport(deps).execute({ actor: admin }), ZendeskImportRunAlreadyActiveError);
      expect((await connections.find()).unwrap().isConnected).toBe(true);
      expect((await setups.find()).unwrap().isFinished).toBe(false);
    });

    it('deletes the sealed token and marks the setup finished, read-only afterwards; a second time changes nothing', async () => {
      const runId = expectOk(await start()).run.id;
      await finishRun(runId, 'COMPLETED');

      expectOk(await new FinishZendeskImport(deps).execute({ actor: admin, correlationId: 'corr-9' }));
      expectOk(await new FinishZendeskImport(deps).execute({ actor: admin }));

      expect((await connections.find()).unwrap().toSnapshot().token).toBeNull();
      expect((await setups.find()).unwrap().isFinished).toBe(true);
      expect(connections.outbox.map((event) => event.type)).toContain(ZENDESK_IMPORT_DISCONNECTED);
      expect(setups.outbox.filter((event) => event.type === ZENDESK_IMPORT_FINISHED).map((event) => event.correlationId)).toEqual(['corr-9']);
      expectErr(await start(), ZendeskNotConnectedError);
    });

    it('finishes an organization that never saved a mapping', async () => {
      deps = { ...deps, setups: new InMemoryZendeskImportSetupRepository() };

      expectOk(await new FinishZendeskImport(deps).execute({ actor: admin }));

      expect((await deps.setups.find()).unwrap().isFinished).toBe(true);
    });

    it('refuses to start a run on a finished setup even when connected again only before it finished', async () => {
      const setup = (await setups.find()).unwrap();
      setup.finish(ctx());
      expectOk(await setups.save(setup));

      expectErr(await start(), ZendeskImportFinishedError);
      expectErr(await new FinishZendeskImport(deps).execute({ actor: productAdmin }), InsufficientRoleError);
    });
  });
});
