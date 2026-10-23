import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { ZendeskImportRunReader } from '../../../application/ports/zendesk-import-run.reader.js';
import { ZendeskImportRun } from '../../../domain/zendesk-import-run.js';
import type { ZendeskImportRunRepository } from '../../../domain/zendesk-import-run.repository.js';

export interface ZendeskImportRunReaderWorld {
  readonly repository: ZendeskImportRunRepository;
  readonly reader: ZendeskImportRunReader;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo reader of the runs must pass (ADR-0079 §5, §6: the runs of the panel and the cutover's cursor). */
export function zendeskImportRunReaderContract(make: () => Promise<ZendeskImportRunReaderWorld>): void {
  let world: ZendeskImportRunReaderWorld;
  const clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } }));

  /** Stores a run that ends as asked: completed (with a cursor and some failed tickets), failed, or left queued. */
  async function stored(end: 'COMPLETED' | 'FAILED' | 'QUEUED', options: { readonly dryRun?: boolean; readonly failed?: number; readonly cursor?: string | null; readonly includeClosed?: boolean } = {}): Promise<string> {
    const { dryRun = false, failed = 0, cursor = 'c-1', includeClosed = false } = options;
    const run = expectOk(ZendeskImportRun.queue({ dryRun, includeClosed, start: { kind: 'START_TIME', startTime: new Date(0) } }, ctx()));
    if (end !== 'QUEUED') {
      expectOk(run.begin(ctx()));
      expectOk(run.recordPage({ cursor, endOfStream: true, collected: failed, leftOut: {} }, clock.now()));
      for (let i = 0; i < failed; i += 1) expectOk(run.recordItem({ outcome: 'failed', attachmentsSkipped: 0, sideConversations: 0 }, clock.now()));
      expectOk(end === 'COMPLETED' ? run.complete(ctx()) : run.fail('ZENDESK_UNAVAILABLE', ctx()));
    }
    expectOk(await world.repository.save(run));
    clock.advance({ seconds: 1 });
    return run.id;
  }

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('lists the runs newest first, a page at a time, and answers the newest', async () => {
    expect((await world.reader.latest()).isNone()).toBe(true);
    const ids = [await stored('COMPLETED'), await stored('FAILED'), await stored('QUEUED')];

    const first = await world.reader.list(undefined, 2);
    expect(first.map((run) => run.id)).toEqual([ids[2], ids[1]]);
    expect((await world.reader.list(ids[1], 2)).map((run) => run.id)).toEqual([ids[0]]);
    expect((await world.reader.latest()).unwrap()).toMatchObject({ id: ids[2], state: 'QUEUED' });
  });

  // P4 review: the cursor is the caller's text; any letter case is the same position, and a value that is not an id is no page.
  it('reads the cursor of a page in any letter case, and answers no page for one that is not an id', async () => {
    const ids = [await stored('COMPLETED'), await stored('FAILED')];
    const before = ids[1] ?? '';

    expect((await world.reader.list(before.toUpperCase(), 10)).map((run) => run.id)).toEqual([ids[0]]);
    expect(await world.reader.list('not-an-id', 10)).toEqual([]);
  });

  it('answers the newest complete import for the cutover: not a preview, not one with failed tickets, not one without a cursor', async () => {
    expect((await world.reader.lastCompleteImport(false)).isNone()).toBe(true);
    const complete = await stored('COMPLETED', { cursor: 'c-7' });
    await stored('COMPLETED', { dryRun: true });
    await stored('COMPLETED', { failed: 1 });
    await stored('COMPLETED', { cursor: null });
    await stored('FAILED');

    expect((await world.reader.lastCompleteImport(false)).unwrap()).toMatchObject({ id: complete, cursor: 'c-7' });
  });

  // P4 review: a cutover resumes only from an import with the same «incluir cerrados» (the other skipped or took the closed tickets before its cursor).
  it('answers the newest complete import with the same «incluir cerrados» only', async () => {
    const without = await stored('COMPLETED', { cursor: 'c-1' });
    expect((await world.reader.lastCompleteImport(true)).isNone()).toBe(true);
    const withClosed = await stored('COMPLETED', { cursor: 'c-2', includeClosed: true });

    expect((await world.reader.lastCompleteImport(false)).unwrap()).toMatchObject({ id: without, cursor: 'c-1' });
    expect((await world.reader.lastCompleteImport(true)).unwrap()).toMatchObject({ id: withClosed, cursor: 'c-2' });
  });

  it('answers the runs that finished before a time (the item cleanup), never an active one', async () => {
    const done = await stored('FAILED');
    const cutoff = clock.now();
    await stored('COMPLETED');
    await stored('QUEUED');

    expect(await world.reader.finishedBefore(cutoff)).toEqual([done]);
    expect(await world.reader.finishedBefore(new Date(0))).toEqual([]);
  });

  it('reads nothing of another organization', async () => {
    await stored('COMPLETED');
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await world.reader.list(undefined, 10)).toEqual([]);
      expect((await world.reader.latest()).isNone()).toBe(true);
      expect((await world.reader.lastCompleteImport(false)).isNone()).toBe(true);
      expect(await world.reader.finishedBefore(clock.now())).toEqual([]);
    });
  });
}
