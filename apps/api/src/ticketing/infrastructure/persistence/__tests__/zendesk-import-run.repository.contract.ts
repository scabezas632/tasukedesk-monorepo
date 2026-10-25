import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { ZENDESK_IMPORT_RUN_FINISHED, ZENDESK_IMPORT_RUN_STARTED, ZendeskImportRun } from '../../../domain/zendesk-import-run.js';
import type { ZendeskImportRunQueueRequest } from '../../../domain/zendesk-import-run.js';
import { ZendeskImportRunAlreadyActiveError } from '../../../domain/zendesk-import.errors.js';
import type { ZendeskImportRunRepository } from '../../../domain/zendesk-import-run.repository.js';

export interface ZendeskImportRunRepositoryWorld {
  readonly repository: ZendeskImportRunRepository;
  reset(): Promise<void>;
  /** The events written with the runs, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const ADMIN = '00000000-0000-7000-8000-0000000000e1';

/** The suite both the in-memory and the Mongo run repository must pass (ADR-0079 §4). */
export function zendeskImportRunRepositoryContract(make: () => Promise<ZendeskImportRunRepositoryWorld>): void {
  let world: ZendeskImportRunRepositoryWorld;
  const clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const adminCtx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } }));
  const systemCtx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const queued = (overrides: Partial<ZendeskImportRunQueueRequest> = {}): ZendeskImportRun =>
    expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'START_TIME', startTime: new Date('2025-01-01T00:00:00.000Z') }, ...overrides }, adminCtx()));
  const reload = async (id: string): Promise<ZendeskImportRun> => (await world.repository.findById(id)).unwrap();

  it('stores a new run with its event and reads it back', async () => {
    const run = queued({ dryRun: true, includeClosed: true });
    expectOk(await world.repository.save(run));
    expect((await reload(run.id)).toSnapshot()).toEqual({ ...run.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: ZENDESK_IMPORT_RUN_STARTED, payload: { runId: run.id, dryRun: true, includeClosed: true, from: 'START_TIME', startedBy: 'AGENT' } }]);
  });

  it('keeps the created-since cutoff of a run, and none when it has none', async () => {
    const cutoff = new Date('2025-06-01T00:00:00.000Z');
    const withCutoff = queued({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
    expectOk(await world.repository.save(withCutoff));
    expect((await reload(withCutoff.id)).toSnapshot()).toEqual({ ...withCutoff.toSnapshot(), version: 1 });
    expect((await reload(withCutoff.id)).createdSince).toEqual(cutoff);
    const loaded = await reload(withCutoff.id);
    expectOk(loaded.cancel(systemCtx()));
    expectOk(await world.repository.save(loaded));
    const without = queued();
    expectOk(await world.repository.save(without));
    expect((await reload(without.id)).toSnapshot().createdSince).toBeNull();
  });

  it('keeps the progress, the cursor and the counters by reason, and the end with its event', async () => {
    const run = queued({ start: { kind: 'CURSOR', cursor: 'c-0' } });
    expectOk(await world.repository.save(run));
    const loaded = await reload(run.id);
    expectOk(loaded.begin(systemCtx()));
    expectOk(loaded.recordPage({ cursor: 'c-1', endOfStream: true, collected: 3, leftOut: { unmapped_brand: 1 } }, clock.now()));
    expectOk(loaded.recordItem({ outcome: 'skipped', reason: 'already_imported', attachmentsSkipped: 1, sideConversations: 2 }, clock.now()));
    expectOk(loaded.requestCancel());
    expectOk(await world.repository.save(loaded));
    const progressed = await reload(run.id);
    expect(progressed.toSnapshot()).toEqual({ ...loaded.toSnapshot(), version: 2 });
    expectOk(progressed.fail('ZENDESK_UNAVAILABLE', systemCtx()));
    expectOk(await world.repository.save(progressed));
    expect((await reload(run.id)).toSnapshot()).toMatchObject({ version: 3, state: 'FAILED', failureReason: 'ZENDESK_UNAVAILABLE', finishedAt: clock.now() });
    expect((await world.events()).map((event) => event.type)).toEqual([ZENDESK_IMPORT_RUN_STARTED, ZENDESK_IMPORT_RUN_FINISHED]);
  });

  it('finds the active run of the organization, and none once it finished', async () => {
    expect((await world.repository.findActive()).isNone()).toBe(true);
    const run = queued();
    expectOk(await world.repository.save(run));
    expect((await world.repository.findActive()).unwrap().id).toBe(run.id);
    const loaded = await reload(run.id);
    expectOk(loaded.cancel(systemCtx()));
    expectOk(await world.repository.save(loaded));
    expect((await world.repository.findActive()).isNone()).toBe(true);
  });

  it('refuses a second active run of the organization and writes nothing; another may start once the first finished', async () => {
    const first = queued();
    expectOk(await world.repository.save(first));
    const second = queued();
    expectErr(await world.repository.save(second), ZendeskImportRunAlreadyActiveError);
    expect((await world.repository.findById(second.id)).isNone()).toBe(true);
    expect(await world.events()).toHaveLength(1);

    const loaded = await reload(first.id);
    expectOk(loaded.begin(systemCtx()));
    expectOk(loaded.fail('ZENDESK_UNAUTHORIZED', systemCtx()));
    expectOk(await world.repository.save(loaded));
    expectOk(await world.repository.save(second));
    expect((await world.repository.findActive()).unwrap().id).toBe(second.id);
  });

  it('lets each organization have its own active run (ADR-0030)', async () => {
    expectOk(await world.repository.save(queued()));
    await inTenant(OTHER_TENANT_ID, async () => {
      const other = expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'CURSOR', cursor: 'c' } }, contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'import' } }))));
      expectOk(await world.repository.save(other));
      expect((await world.repository.findActive()).unwrap().id).toBe(other.id);
    });
  });

  it('refuses a stale write with ConcurrencyError and writes nothing', async () => {
    const run = queued();
    expectOk(await world.repository.save(run));
    const [first, second] = [await reload(run.id), await reload(run.id)];
    expectOk(first.begin(systemCtx()));
    expectOk(await world.repository.save(first));
    expectOk(second.cancel(systemCtx()));
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await reload(run.id)).runState).toBe('RUNNING');
  });

  it('finds a run by its id in any letter case, and answers None for an unknown id or a value that is not one', async () => {
    const run = ZendeskImportRun.fromSnapshot({ ...queued().toSnapshot(), id: '00000000-0000-7000-8000-0000000000fe' });
    expectOk(await world.repository.save(run));
    expect((await world.repository.findById('00000000-0000-7000-8000-0000000000FE')).unwrap().id).toBe(run.id);
    expect((await world.repository.findById('00000000-0000-7000-8000-0000000000fd')).isNone()).toBe(true);
    expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
  });

  it('never shows a run of another organization (ADR-0030)', async () => {
    const run = queued();
    expectOk(await world.repository.save(run));
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findById(run.id)).isNone()).toBe(true);
      expect((await world.repository.findActive()).isNone()).toBe(true);
    });
  });
}
