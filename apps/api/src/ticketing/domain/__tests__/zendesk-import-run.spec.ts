import { ticketingEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import {
  ZENDESK_IMPORT_RUN_FAILURE_REASONS,
  ZENDESK_IMPORT_RUN_FINISHED,
  ZENDESK_IMPORT_RUN_STARTED,
  ZendeskImportRun,
  ZendeskImportRunPhase,
  ZendeskImportRunState,
} from '../zendesk-import-run.js';
import type { ZendeskImportRunQueueRequest } from '../zendesk-import-run.js';
import { InvalidZendeskImportRunError, ZendeskImportRunStateError } from '../zendesk-import.errors.js';

const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' };
const clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (actor: ActorRef = system) => contexts.create({ actor, correlationId: 'corr-1' });

const request = (overrides: Partial<ZendeskImportRunQueueRequest> = {}): ZendeskImportRunQueueRequest => ({
  dryRun: false,
  includeClosed: false,
  start: { kind: 'START_TIME', startTime: new Date('2025-01-01T00:00:00.000Z') },
  ...overrides,
});
const queued = (overrides: Partial<ZendeskImportRunQueueRequest> = {}, actor: ActorRef = admin): ZendeskImportRun => expectOk(ZendeskImportRun.queue(request(overrides), ctx(actor)));
const running = (overrides: Partial<ZendeskImportRunQueueRequest> = {}): ZendeskImportRun => {
  const run = queued(overrides);
  expectOk(run.begin(ctx()));
  return run;
};

/** ADR-0079 §4: a run of the Zendesk import, advanced in batches by a scheduler task; its counters and state live in the database. */
describe('ZendeskImportRun', () => {
  // The domain owns the failure reasons and the event contract mirrors them (zod-4): a code added to one and not to the other fails here.
  it('has the same failure reasons as the finished event declares', () => {
    const reason = ticketingEventSchemas['ticketing.zendesk-import-run-finished'].shape.reason.unwrap();
    expect([...reason.options]).toEqual([...ZENDESK_IMPORT_RUN_FAILURE_REASONS]);
  });

  it('is queued by the administrator who started it, with zero counters, and records that it started (ids and closed words only)', () => {
    const run = queued({ dryRun: true, includeClosed: true });
    expect(run.toSnapshot()).toMatchObject({
      version: 0,
      state: ZendeskImportRunState.QUEUED,
      phase: ZendeskImportRunPhase.COLLECTING,
      dryRun: true,
      includeClosed: true,
      cursor: null,
      startedBy: { kind: 'AGENT', agentId: ADMIN },
      cancelRequested: false,
      queuedAt: clock.now(),
      startedAt: null,
      finishedAt: null,
      failureReason: null,
      counters: { collected: 0, imported: 0, updated: 0, skipped: {}, rejected: {}, leftOut: {}, failed: 0, wouldImport: 0, wouldUpdate: 0, attachmentsSkipped: 0, sideConversations: 0 },
    });
    expect(run.isActive).toBe(true);
    expect(run.peekEvents().map(({ type, payload, aggregateType, productId }) => ({ type, payload, aggregateType, productId }))).toEqual([
      { type: ZENDESK_IMPORT_RUN_STARTED, aggregateType: 'ZendeskImportRun', productId: null, payload: { runId: run.id, dryRun: true, includeClosed: true, from: 'START_TIME', startedBy: 'AGENT' } },
    ]);
  });

  it('is started by the system (the import command) from a saved cursor', () => {
    const run = queued({ start: { kind: 'CURSOR', cursor: 'c-41' } }, system);
    expect(run.toSnapshot()).toMatchObject({ startedBy: { kind: 'SYSTEM' }, start: { kind: 'CURSOR', cursor: 'c-41' }, cursor: null });
    expect(run.resumePosition).toEqual({ cursor: 'c-41' });
    expect(run.peekEvents()[0]?.payload).toMatchObject({ from: 'CURSOR', startedBy: 'SYSTEM' });
  });

  it.each([
    ['an empty cursor', { start: { kind: 'CURSOR', cursor: ' ' } } as const, 'start'],
    ['a start time that is no date', { start: { kind: 'START_TIME', startTime: new Date('nope') } } as const, 'start'],
  ])('refuses %s', (_label, overrides, field) => {
    expect(expectErr(ZendeskImportRun.queue(request(overrides), ctx(admin)), InvalidZendeskImportRunError).field).toBe(field);
  });

  it('refuses a starter that is neither an agent nor the system', () => {
    const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, apiKeyId: ADMIN, productId: ADMIN } as ActorRef;
    expect(expectErr(ZendeskImportRun.queue(request(), ctx(service)), InvalidZendeskImportRunError).field).toBe('startedBy');
  });

  it('has no created-since cutoff unless asked', () => {
    expect(queued().toSnapshot().createdSince).toBeNull();
    expect(queued().createdSince).toBeUndefined();
  });

  it('keeps the created-since cutoff it was queued with (a copy: changing the given date changes nothing)', () => {
    const cutoff = new Date('2025-06-01T00:00:00.000Z');
    const run = queued({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
    cutoff.setUTCFullYear(2000);
    expect(run.toSnapshot().createdSince).toEqual(new Date('2025-06-01T00:00:00.000Z'));
    expect(run.createdSince).toEqual(new Date('2025-06-01T00:00:00.000Z'));
    expect(ZendeskImportRun.fromSnapshot(run.toSnapshot()).createdSince).toEqual(new Date('2025-06-01T00:00:00.000Z'));
  });

  it('accepts a created-since cutoff of right now', () => {
    expect(queued({ createdSince: clock.now() }).createdSince).toEqual(clock.now());
  });

  it.each([
    ['that is no date', new Date('nope'), 'NOT_A_DATE'],
    ['in the future', new Date('2026-10-23T12:00:00.001Z'), 'IN_THE_FUTURE'],
  ])('refuses a created-since cutoff %s, naming the field and why', (_label, createdSince, reason) => {
    const error = expectErr(ZendeskImportRun.queue(request({ createdSince }), ctx(admin)), InvalidZendeskImportRunError);
    expect(error.field).toBe('createdSince');
    expect(error.problemField).toEqual({ field: 'createdSince', reason });
  });

  it('begins once: QUEUED to RUNNING, and a repeated begin changes nothing', () => {
    const run = queued();
    expect(expectOk(run.begin(ctx()))).toBe(true);
    expect(run.toSnapshot()).toMatchObject({ state: ZendeskImportRunState.RUNNING, startedAt: clock.now() });
    expect(expectOk(run.begin(ctx()))).toBe(false);
  });

  it('collects page by page: counts, saves the cursor, and moves to IMPORTING at the end of the export', () => {
    const run = running();
    expectOk(run.recordPage({ cursor: 'c1', endOfStream: false, collected: 3, leftOut: { unmapped_brand: 1 } }, clock.now()));
    expect(run.resumePosition).toEqual({ cursor: 'c1' });
    expectOk(run.recordPage({ cursor: null, endOfStream: true, collected: 2, leftOut: { unmapped_brand: 1, deleted: 1 } }, clock.now()));
    expect(run.toSnapshot()).toMatchObject({ phase: ZendeskImportRunPhase.IMPORTING, cursor: 'c1', counters: { collected: 5, leftOut: { unmapped_brand: 2, deleted: 1 } } });
    expect(expectErr(run.recordPage({ cursor: 'c2', endOfStream: true, collected: 1, leftOut: {} }, clock.now()), ZendeskImportRunStateError).transition).toBe('RECORD_PAGE');
  });

  it('counts the outcome of each imported item by its kind and reason', () => {
    const run = running();
    expectOk(run.recordPage({ cursor: 'c1', endOfStream: true, collected: 9, leftOut: {} }, clock.now()));
    const outcomes = [
      { outcome: 'imported', attachmentsSkipped: 2, sideConversations: 1 },
      { outcome: 'updated', attachmentsSkipped: 0, sideConversations: 0 },
      { outcome: 'skipped', reason: 'already_imported', attachmentsSkipped: 0, sideConversations: 0 },
      { outcome: 'rejected', reason: 'unknown_product', attachmentsSkipped: 0, sideConversations: 0 },
      { outcome: 'left_out', reason: 'gone', attachmentsSkipped: 0, sideConversations: 0 },
      { outcome: 'failed', attachmentsSkipped: 0, sideConversations: 3 },
      { outcome: 'would_import', attachmentsSkipped: 0, sideConversations: 0 },
      { outcome: 'would_update', attachmentsSkipped: 0, sideConversations: 0 },
      { outcome: 'rejected', reason: 'unknown_product', attachmentsSkipped: 0, sideConversations: 0 },
    ] as const;
    for (const outcome of outcomes) expectOk(run.recordItem(outcome, clock.now()));
    expect(run.toSnapshot().counters).toEqual({
      collected: 9,
      imported: 1,
      updated: 1,
      skipped: { already_imported: 1 },
      rejected: { unknown_product: 2 },
      leftOut: { gone: 1 },
      failed: 1,
      wouldImport: 1,
      wouldUpdate: 1,
      attachmentsSkipped: 2,
      sideConversations: 2,
    });
  });

  it('refuses an item outcome while still collecting', () => {
    const run = running();
    expect(expectErr(run.recordItem({ outcome: 'imported', attachmentsSkipped: 0, sideConversations: 0 }, clock.now()), ZendeskImportRunStateError).transition).toBe('RECORD_ITEM');
  });

  it('completes and records how it finished, with its counters as totals', () => {
    const run = running({ dryRun: true });
    expectOk(run.recordPage({ cursor: 'c1', endOfStream: true, collected: 2, leftOut: { deleted: 1 } }, clock.now()));
    expectOk(run.recordItem({ outcome: 'would_import', attachmentsSkipped: 0, sideConversations: 0 }, clock.now()));
    run.pullEvents();
    expectOk(run.complete(ctx()));
    expect(run.toSnapshot()).toMatchObject({ state: ZendeskImportRunState.COMPLETED, finishedAt: clock.now() });
    expect(run.isActive).toBe(false);
    expect(run.peekEvents().map(({ type, payload }) => ({ type, payload }))).toEqual([
      {
        type: ZENDESK_IMPORT_RUN_FINISHED,
        payload: {
          runId: run.id,
          status: 'COMPLETED',
          dryRun: true,
          reason: null,
          counters: { collected: 2, imported: 0, updated: 0, skipped: 0, rejected: 0, leftOut: 1, failed: 0, wouldImport: 1, wouldUpdate: 0, attachmentsSkipped: 0, sideConversations: 0 },
        },
      },
    ]);
  });

  it('refuses to complete while collecting', () => {
    expect(expectErr(running().complete(ctx()), ZendeskImportRunStateError).transition).toBe('COMPLETE');
  });

  it('fails with a reason code, from QUEUED or RUNNING', () => {
    const run = queued();
    expectOk(run.fail('ZENDESK_UNAUTHORIZED', ctx()));
    expect(run.toSnapshot()).toMatchObject({ state: ZendeskImportRunState.FAILED, failureReason: 'ZENDESK_UNAUTHORIZED' });
    expect(run.peekEvents().at(-1)?.payload).toMatchObject({ status: 'FAILED', reason: 'ZENDESK_UNAUTHORIZED' });
  });

  it('is cancelled in two steps: the request marks it, the next batch closes it', () => {
    const run = running();
    expect(expectOk(run.requestCancel())).toBe(true);
    expect(expectOk(run.requestCancel())).toBe(false);
    expect(run.toSnapshot()).toMatchObject({ state: ZendeskImportRunState.RUNNING, cancelRequested: true });
    expectOk(run.cancel(ctx()));
    expect(run.toSnapshot()).toMatchObject({ state: ZendeskImportRunState.CANCELLED, finishedAt: clock.now() });
    expect(run.peekEvents().at(-1)?.payload).toMatchObject({ status: 'CANCELLED' });
  });

  it('changes nothing once finished', () => {
    const run = queued();
    expectOk(run.cancel(ctx()));
    for (const attempt of [() => run.begin(ctx()), () => run.requestCancel(), () => run.fail('ZENDESK_MALFORMED', ctx()), () => run.cancel(ctx()), () => run.complete(ctx())]) {
      expectErr(attempt(), ZendeskImportRunStateError);
    }
    expect(run.peekEvents().filter((event) => event.type === ZENDESK_IMPORT_RUN_FINISHED)).toHaveLength(1);
  });

  it('round-trips through its snapshot without sharing state', () => {
    const run = running();
    expectOk(run.recordPage({ cursor: 'c1', endOfStream: false, collected: 1, leftOut: { deleted: 1 } }, clock.now()));
    const snapshot = run.toSnapshot();
    const copy = ZendeskImportRun.fromSnapshot(snapshot);
    expectOk(copy.recordPage({ cursor: 'c2', endOfStream: false, collected: 1, leftOut: { deleted: 1 } }, clock.now()));
    expect(run.toSnapshot()).toEqual(snapshot);
    expect(copy.toSnapshot().counters.leftOut).toEqual({ deleted: 2 });
  });

  // ADR-0079 §4, P4: the stale-run sweep tells a run that still progresses (a CLI run has no task) from one nobody drives any more.
  it('keeps when it last progressed: queued, begun, each page, each item and its end', () => {
    const at = (minutes: number) => new Date(clock.now().getTime() + minutes * 60_000);
    const run = expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'CURSOR', cursor: 'c0' } }, ctx()));
    expect(run.lastProgressAt).toEqual(clock.now());

    expectOk(run.begin(ctx()));
    expectOk(run.recordPage({ cursor: 'c1', endOfStream: true, collected: 1, leftOut: {} }, at(5)));
    expect(run.lastProgressAt).toEqual(at(5));
    expectOk(run.recordItem({ outcome: 'imported', attachmentsSkipped: 0, sideConversations: 0 }, at(9)));
    expect(run.toSnapshot().lastProgressAt).toEqual(at(9));
  });
});
