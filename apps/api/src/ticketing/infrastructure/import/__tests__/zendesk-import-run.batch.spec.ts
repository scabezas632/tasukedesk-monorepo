import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryZendeskImportItemRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { InMemoryZendeskImportRunRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-run.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { ZendeskImportRunAlreadyActiveError } from '../../../domain/zendesk-import.errors.js';
import type { ImportHistoricalTicketCommand, ImportHistoricalTicketError, ImportHistoricalTicketOutcome, ImportHistoricalTicketPreview } from '../../../application/import-historical-ticket.js';
import type { ImportedTicketRecord } from '../../../application/ports/ticket-import.source.js';
import { ZENDESK_IMPORT_RUN_FINISHED, ZendeskImportRun } from '../../../domain/zendesk-import-run.js';
import type { ZendeskImportRunQueueRequest } from '../../../domain/zendesk-import-run.js';
import { parseZendeskMapping } from '../zendesk/zendesk-mapping.js';
import { ZendeskImportRunBatch } from '../zendesk-import-run.batch.js';
import type { ZendeskRunConnections } from '../zendesk-run-connections.js';
import { AGENT, BRAND_ID, CONNECTION, FakeZendesk, PRODUCT_ID, REQUESTER, at, commentsPage, incrementalPage, json, notificationsPage, zdComment, zdTicket } from '../zendesk/__tests__/fake-zendesk.js';

const INCREMENTAL = '/api/v2/incremental/tickets/cursor.json';
const SECRET_SUBJECT = 'Cannot log in';
const mapping = parseZendeskMapping({ brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'support@acme.example' } } }).unwrap();

type Answer = Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError> | Error;

/** The use case, played: each Zendesk id answers its scripted outcomes in order (the last again), `imported` by default. */
class FakeImporter {
  readonly executed: ImportHistoricalTicketCommand[] = [];
  readonly previewed: ImportHistoricalTicketCommand[] = [];
  readonly answers = new Map<string, Answer[]>();
  readonly imported = new Set<string>();
  private next = 1;

  wasImported(ref: Pick<ImportedTicketRecord, 'system' | 'sourceId' | 'productId'>): Promise<boolean> {
    return Promise.resolve(this.imported.has(ref.sourceId));
  }

  execute(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError>> {
    this.executed.push(command);
    const scripted = this.answers.get(command.record.sourceId);
    const answer = scripted === undefined ? undefined : scripted.length > 1 ? scripted.shift() : scripted[0];
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(
      answer ?? Ok({ outcome: 'imported', ticketId: `t-${command.record.sourceId}`, number: `IBU-${this.next++}`, comments: command.record.comments.length, attachmentsSkipped: [] }),
    );
  }

  preview(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketPreview, never>> {
    this.previewed.push(command);
    return Promise.resolve(Ok({ outcome: 'would_import', comments: command.record.comments.length }));
  }
}

/** ADR-0079 §4: the batched engine of a run, one batch per execution of `ticketing.zendesk-import-run`. */
describe('ZendeskImportRunBatch', () => {
  let clock: FakeClock;
  let zendesk: FakeZendesk;
  let runs: InMemoryZendeskImportRunRepository;
  let items: InMemoryZendeskImportItemRepository;
  let importer: FakeImporter;
  let logger: FakeAppLogger;
  let connected: boolean | 'MAPPING_INVALID';
  let batch: ZendeskImportRunBatch;
  let contexts: DefaultDomainContextFactory;

  const connections: ZendeskRunConnections = {
    connectionFor: () => Promise.resolve(connected === true ? Ok({ connection: CONNECTION, mapping }) : Err(connected === false ? 'CONNECTION_UNAVAILABLE' : connected)),
  };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
    zendesk = new FakeZendesk();
    runs = new InMemoryZendeskImportRunRepository();
    items = new InMemoryZendeskImportItemRepository();
    importer = new FakeImporter();
    logger = new FakeAppLogger();
    connected = true;
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    batch = new ZendeskImportRunBatch({
      runs,
      items,
      connections,
      importerFor: () => importer,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts,
      clock,
      logger,
      fetchImpl: zendesk.fetch,
      sleep: () => Promise.resolve(),
      batchSize: 2,
    });
    zendesk.on(at('/api/v2/users/show_many.json'), json({ users: [REQUESTER, AGENT] }));
  });

  const queue = async (overrides: Partial<ZendeskImportRunQueueRequest> = {}): Promise<string> => {
    const run = expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'START_TIME', startTime: new Date('2025-01-01T00:00:00Z') }, ...overrides }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } })));
    expectOk(await runs.save(run));
    return run.id;
  };
  const advance = (runId: string, deferredSince?: Date) => batch.advance({ runId, tenantId: TEST_TENANT_ID, ...(deferredSince === undefined ? {} : { deferredSince }) });
  const stored = (runId: string) => runs.snapshotOf(runId);
  /** A ticket the import phase asks again for by id, with one comment and nothing else. */
  const fetchable = (id: number, overrides: Record<string, unknown> = {}) => {
    zendesk
      .on(at(`/api/v2/tickets/${id}.json`), json({ ticket: zdTicket({ id, ...overrides }) }))
      .on(at(`/api/v2/tickets/${id}/comments.json`), json(commentsPage([zdComment({ id: id * 10 })])))
      .on(at('/api/v2/email_notifications.json', { 'filter[ticket_id]': String(id) }), json(notificationsPage([])))
      .on(at(`/api/v2/tickets/${id}/side_conversations.json`), json({ side_conversations: [] }));
  };
  /** Runs batches until the task would complete; the outcomes in order. */
  const drain = async (runId: string): Promise<TaskOutcome[]> => {
    const outcomes: TaskOutcome[] = [];
    for (let guard = 0; guard < 20; guard += 1) {
      const outcome = await advance(runId);
      outcomes.push(outcome);
      if (outcome.kind !== 'RESCHEDULED') return outcomes;
    }
    throw new Error('the run never finished');
  };

  describe('collection', () => {
    it('reads one export page per batch from the start, stores its heads and saves the cursor, asking for no comment', async () => {
      const runId = await queue();
      zendesk
        .on(at(INCREMENTAL, { start_time: String(Date.UTC(2025, 0, 1) / 1000) }), json(incrementalPage([zdTicket({ id: 1 }), zdTicket({ id: 2, status: 'deleted' })], 'c1', false)))
        .on(at(INCREMENTAL, { cursor: 'c1' }), json(incrementalPage([zdTicket({ id: 3 })], 'c2', true)));

      expect(await advance(runId)).toEqual(TaskOutcome.rescheduled(clock.now()));
      expect(stored(runId)).toMatchObject({ state: 'RUNNING', phase: 'COLLECTING', cursor: 'c1', startedAt: clock.now(), counters: { collected: 2, leftOut: { deleted: 1 } } });
      expect(await items.find(runId, '2')).toMatchObject({ outcome: 'left_out', reason: 'deleted' });

      expect(await advance(runId)).toEqual(TaskOutcome.rescheduled(clock.now()));
      expect(stored(runId)).toMatchObject({ phase: 'IMPORTING', cursor: 'c2', counters: { collected: 3 } });
      expect(zendesk.requests.map((request) => request.url.pathname)).toEqual([INCREMENTAL, INCREMENTAL]);
    });

    // ADR-0079 «Actualización (2026-10-25)»: tickets of a brand the mapping leaves out, and tickets created before the cutoff, are counted with no item.
    it('counts the tickets of an unmapped brand and the ones created before the cutoff with no item, and keeps the item of every other one', async () => {
      const cutoff = new Date('2026-06-01T00:00:00Z');
      const runId = await queue({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
      zendesk.on(
        at(INCREMENTAL, { start_time: String(cutoff.getTime() / 1000) }),
        json(
          incrementalPage(
            [
              zdTicket({ id: 1, created_at: '2026-07-01T00:00:00Z' }),
              zdTicket({ id: 2, created_at: '2026-07-01T00:00:00Z', brand_id: 999 }),
              zdTicket({ id: 3, created_at: '2026-01-01T00:00:00Z' }),
              zdTicket({ id: 4, created_at: '2026-01-01T00:00:00Z', brand_id: 999 }),
              zdTicket({ id: 5, created_at: '2026-07-01T00:00:00Z', status: 'deleted' }),
              zdTicket({ id: 6, created_at: '2026-07-01T00:00:00Z', status: 'solved' }),
            ],
            'c1',
            true,
          ),
        ),
      );

      await advance(runId);

      expect(stored(runId)).toMatchObject({ phase: 'IMPORTING', counters: { collected: 6, leftOut: { unmapped_brand: 1, created_before_start: 2, deleted: 1, not_open: 1 } } });
      expect((await items.listAfter(runId, undefined, 10)).map((item) => [item.zendeskId, item.outcome, item.reason])).toEqual([
        ['1', 'pending', undefined],
        ['5', 'left_out', 'deleted'],
        ['6', 'left_out', 'not_open'],
      ]);
      expect(logger.infos.find((line) => line.event === 'zendesk_import_run_page_collected')?.fields).toMatchObject({ read: 6, collected: 6, leftOut: 5 });
    });

    // Documented in the guides: with no item there is no way to tell a count-only ticket was seen, so one the export hands out again counts again.
    it('counts a count-only ticket the export hands out twice (updated again while collecting) twice, still with no item', async () => {
      const cutoff = new Date('2026-06-01T00:00:00Z');
      const runId = await queue({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
      const older = zdTicket({ id: 3, created_at: '2026-01-01T00:00:00Z' });
      const unmapped = zdTicket({ id: 4, created_at: '2026-07-01T00:00:00Z', brand_id: 999 });
      zendesk
        .on(at(INCREMENTAL, { start_time: String(cutoff.getTime() / 1000) }), json(incrementalPage([older, unmapped], 'c1', false)))
        .on(at(INCREMENTAL, { cursor: 'c1' }), json(incrementalPage([{ ...older, updated_at: '2026-09-03T11:00:00Z' }, { ...unmapped, updated_at: '2026-09-03T11:00:00Z' }], 'c2', true)));

      await advance(runId);
      await advance(runId);

      expect(stored(runId)).toMatchObject({ phase: 'IMPORTING', counters: { collected: 4, leftOut: { created_before_start: 2, unmapped_brand: 2 } } });
      expect(await items.listAfter(runId, undefined, 10)).toEqual([]);
    });

    it('leaves out at import a ticket whose creation moved before the cutoff, as the collection would', async () => {
      const cutoff = new Date('2026-06-01T00:00:00Z');
      const runId = await queue({ start: { kind: 'START_TIME', startTime: cutoff }, createdSince: cutoff });
      zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1, created_at: '2026-07-01T00:00:00Z' })], 'c1', true)));
      fetchable(1, { created_at: '2026-01-01T00:00:00Z' });

      await drain(runId);

      expect(importer.executed).toEqual([]);
      expect(await items.find(runId, '1')).toMatchObject({ outcome: 'left_out', reason: 'created_before_start' });
    });

    it('resumes from the cursor a run starts from', async () => {
      const runId = await queue({ start: { kind: 'CURSOR', cursor: 'saved' } });
      zendesk.on(at(INCREMENTAL, { cursor: 'saved' }), json(incrementalPage([], null, true)));

      await advance(runId);

      expect(stored(runId)).toMatchObject({ phase: 'IMPORTING', cursor: null });
    });
  });

  describe('import', () => {
    it('imports the pending items oldest first across pages, a batch at a time, then completes with its counters', async () => {
      const runId = await queue();
      zendesk
        .on(at(INCREMENTAL, { start_time: String(Date.UTC(2025, 0, 1) / 1000) }), json(incrementalPage([zdTicket({ id: 1, created_at: '2026-09-03T10:00:00Z' }), zdTicket({ id: 2, created_at: '2026-09-01T10:00:00Z' })], 'c1', false)))
        .on(at(INCREMENTAL, { cursor: 'c1' }), json(incrementalPage([zdTicket({ id: 3, created_at: '2026-09-02T10:00:00Z' })], 'c2', true)));
      for (const id of [1, 2, 3]) fetchable(id);

      const outcomes = await drain(runId);

      expect(importer.executed.map((command) => command.record.sourceId)).toEqual(['2', '3', '1']);
      expect(importer.executed[0]?.actor).toEqual({ type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' });
      expect(outcomes.map((outcome) => outcome.kind)).toEqual(['RESCHEDULED', 'RESCHEDULED', 'RESCHEDULED', 'RESCHEDULED', 'COMPLETED']);
      expect(stored(runId)).toMatchObject({ state: 'COMPLETED', counters: { collected: 3, imported: 3 }, finishedAt: clock.now() });
      expect(await items.find(runId, '2')).toMatchObject({ outcome: 'imported', number: 'IBU-1', comments: 1 });
      expect(runs.outbox.at(-1)).toMatchObject({ type: ZENDESK_IMPORT_RUN_FINISHED, payload: { status: 'COMPLETED', counters: { imported: 3 } } });
    });

    it('previews instead of importing in a dry run', async () => {
      const runId = await queue({ dryRun: true });
      zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 })], 'c1', true)));
      fetchable(1);

      await drain(runId);

      expect(importer.executed).toEqual([]);
      expect(importer.previewed.map((command) => command.record.sourceId)).toEqual(['1']);
      expect(stored(runId)).toMatchObject({ state: 'COMPLETED', counters: { wouldImport: 1 } });
      expect(await items.find(runId, '1')).toMatchObject({ outcome: 'would_import', comments: 1 });
    });

    it('leaves out a ticket Zendesk no longer has, and reports a ticket the use case kept refusing as failed with its code', async () => {
      const runId = await queue();
      zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 }), zdTicket({ id: 2 })], 'c1', true)));
      zendesk.on(at('/api/v2/tickets/1.json'), json({}, 404));
      fetchable(2);
      importer.answers.set('2', [Err(new ConcurrencyError('Ticket', 't-2'))]);

      await drain(runId);

      expect(importer.executed).toHaveLength(3); // tried again: a lost race may pass
      expect(await items.find(runId, '1')).toMatchObject({ outcome: 'left_out', reason: 'gone' });
      expect(await items.find(runId, '2')).toMatchObject({ outcome: 'failed', error: 'CONCURRENT_MODIFICATION' });
      expect(stored(runId)?.counters).toMatchObject({ leftOut: { gone: 1 }, failed: 1 });
    });
  });

  describe('cancel, pauses and failures', () => {
    it('closes a run whose cancel was requested at the start of the next batch, without asking Zendesk', async () => {
      const runId = await queue();
      const run = (await runs.findById(runId)).unwrap();
      expectOk(run.requestCancel());
      expectOk(await runs.save(run));

      expect(await advance(runId)).toEqual(TaskOutcome.completed());

      expect(stored(runId)).toMatchObject({ state: 'CANCELLED' });
      expect(zendesk.requests).toEqual([]);
    });

    it('pauses until Retry-After when Zendesk answers 429, spending no attempt and saving nothing', async () => {
      const runId = await queue();
      zendesk.on(at(INCREMENTAL), json({ error: 'slow down' }, 429, { 'retry-after': '42' }));

      expect(await advance(runId)).toEqual(TaskOutcome.deferred(new Date(clock.now().getTime() + 42_000)));

      expect(stored(runId)).toMatchObject({ state: 'RUNNING', cursor: null, counters: { collected: 0 } });
      expect(logger.warnings.at(-1)).toEqual({ event: 'zendesk_import_run_paused', fields: { runId, endpoint: 'incremental_tickets', status: 429, waitMs: 42_000 } });
    });

    it('pauses a minute when Zendesk stays unavailable, and fails the run once it paused for too long', async () => {
      const runId = await queue();
      zendesk.on(at(INCREMENTAL), json({}, 503));

      expect(await advance(runId)).toEqual(TaskOutcome.deferred(new Date(clock.now().getTime() + 60_000)));
      expect(await advance(runId, new Date(clock.now().getTime() - 3 * 3_600_000))).toEqual(TaskOutcome.completed());

      expect(stored(runId)).toMatchObject({ state: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' });
    });

    it.each([
      [401, 'ZENDESK_UNAUTHORIZED'],
      [403, 'ZENDESK_FORBIDDEN'],
      [422, 'ZENDESK_REJECTED'],
    ] as const)('fails the run when the export answers %i', async (status, reason) => {
      const runId = await queue();
      zendesk.on(at(INCREMENTAL), json({}, status));

      expect(await advance(runId)).toEqual(TaskOutcome.completed());

      expect(stored(runId)).toMatchObject({ state: 'FAILED', failureReason: reason });
      expect(runs.outbox.at(-1)?.payload).toMatchObject({ status: 'FAILED', reason });
    });

    it('fails the run when a ticket asked again by id comes back malformed, keeping what the batch had done', async () => {
      const runId = await queue();
      zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1, created_at: '2026-09-01T10:00:00Z' }), zdTicket({ id: 2, created_at: '2026-09-02T10:00:00Z' })], 'c1', true)));
      fetchable(1);
      zendesk.on(at('/api/v2/tickets/2.json'), json({ ticket: { id: 2 } }));

      await drain(runId);

      expect(await items.find(runId, '1')).toMatchObject({ outcome: 'imported' });
      expect(await items.find(runId, '2')).toMatchObject({ outcome: 'pending' });
      expect(stored(runId)).toMatchObject({ state: 'FAILED', failureReason: 'ZENDESK_MALFORMED', counters: { imported: 1 } });
    });

    it('fails the run when the organization has no Zendesk connection', async () => {
      connected = false;
      const runId = await queue();

      expect(await advance(runId)).toEqual(TaskOutcome.completed());

      expect(stored(runId)).toMatchObject({ state: 'FAILED', failureReason: 'CONNECTION_UNAVAILABLE' });
    });

    // P4 review: a stored mapping the run cannot read is its own reason, not a missing connection.
    it('fails the run as MAPPING_INVALID when the stored mapping cannot be read the way a run reads it', async () => {
      connected = 'MAPPING_INVALID';
      const runId = await queue();

      expect(await advance(runId)).toEqual(TaskOutcome.completed());

      expect(stored(runId)).toMatchObject({ state: 'FAILED', failureReason: 'MAPPING_INVALID' });
      expect(zendesk.requests).toEqual([]);
    });

    it('does nothing for a run that does not exist or already finished', async () => {
      expect(await advance('00000000-0000-7000-8000-0000000000ff')).toEqual(TaskOutcome.completed());
      connected = false;
      const runId = await queue();
      await advance(runId);
      expect(await advance(runId)).toEqual(TaskOutcome.completed());
      expect(zendesk.requests).toEqual([]);
    });

    it('fails an active run for good when its task ran out of attempts', async () => {
      const runId = await queue();

      await batch.giveUp({ runId, tenantId: TEST_TENANT_ID });

      expect(stored(runId)).toMatchObject({ state: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' });
    });
  });

  describe('writes of the run', () => {
    /** The run repository, refusing its next `times` saves with `error` (then writing as usual). */
    const refuseSaves = (error: () => ConcurrencyError | ZendeskImportRunAlreadyActiveError, times: number) => {
      let left = times;
      const save = runs.save.bind(runs);
      runs.save = (run) => {
        if (left === 0) return save(run);
        left -= 1;
        return Promise.resolve(Err(error()));
      };
    };

    it('runs the batch again at once after a stale write: another batch moved the run', async () => {
      const runId = await queue();
      refuseSaves(() => new ConcurrencyError('ZendeskImportRun', runId), 1);

      expect(await advance(runId)).toEqual(TaskOutcome.rescheduled(clock.now()));

      expect(stored(runId)).toMatchObject({ state: 'QUEUED' });
    });

    it('fails the run with WRITE_REFUSED when a write is refused for a reason no new batch changes, instead of rescheduling it at once', async () => {
      const runId = await queue();
      zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 })], 'c1', true)));
      expect(await advance(runId)).toEqual(TaskOutcome.rescheduled(clock.now())); // began and collected
      refuseSaves(() => new ZendeskImportRunAlreadyActiveError(), 1);
      fetchable(1);

      expect(await advance(runId)).toEqual(TaskOutcome.completed());

      expect(stored(runId)).toMatchObject({ state: 'FAILED', failureReason: 'WRITE_REFUSED', counters: { imported: 0 } });
      expect(logger.warnings).toContainEqual({ event: 'zendesk_import_run_write_refused', fields: { runId, error: 'ZENDESK_IMPORT_RUN_ALREADY_ACTIVE' } });
    });

    it('completes the task and logs the run left active when even failing it is refused: no batch loops on it', async () => {
      const runId = await queue();
      refuseSaves(() => new ZendeskImportRunAlreadyActiveError(), 2);

      expect(await advance(runId)).toEqual(TaskOutcome.completed());

      expect(stored(runId)).toMatchObject({ state: 'QUEUED' });
      expect(logger.errors.map((line) => line.event)).toContain('zendesk_import_run_left_active');
    });
  });

  it('logs the run, counts, codes and Zendesk ids only: never a subject, an address or the token (golden rule 7)', async () => {
    const runId = await queue();
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 })], 'c1', true)));
    fetchable(1);

    await drain(runId);

    const logged = JSON.stringify([...logger.lines(), ...logger.errors]);
    expect(logged).toContain(runId);
    for (const secret of [SECRET_SUBJECT, REQUESTER.email, AGENT.email, CONNECTION.apiToken, CONNECTION.email, 'c1']) expect(logged).not.toContain(secret);
  });
});
