import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { RequesterConflictError } from '../../../domain/ticketing.errors.js';
import type { ImportHistoricalTicketCommand, ImportHistoricalTicketError, ImportHistoricalTicketOutcome, ImportHistoricalTicketPreview } from '../../../application/import-historical-ticket.js';
import type { ImportedTicketRecord } from '../../../application/ports/ticket-import.source.js';
import type { ZendeskReadOptions, ZendeskSourceItem } from '../zendesk/zendesk-ticket.source.js';
import type { ZendeskFailure } from '../zendesk/zendesk.client.js';
import { ZendeskImportRun } from '../zendesk-import.run.js';
import type { ZendeskImportOptions } from '../zendesk-import.run.js';

const SECRET_EMAIL = 'jane.doe@customer.example';
const SECRET_SUBJECT = 'My card was charged twice';
const SECRET_FILE = 'statement-jane.pdf';
const importer: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' };

const record = (sourceId: string, createdAt: string, sideConversationCount = 0): ImportedTicketRecord => ({
  system: 'ZENDESK',
  sourceId,
  productId: '00000000-0000-7000-8000-0000000000aa',
  statusCategory: StatusCategory.OPEN,
  subject: SECRET_SUBJECT,
  priority: 'NORMAL',
  mailboxAddress: 'support@acme.example',
  requester: { email: SECRET_EMAIL, name: 'Jane Doe' },
  createdAt: new Date(createdAt),
  statusChangedAt: new Date(createdAt),
  comments: [],
  sideConversationCount,
});

const ticket = (sourceId: string, createdAt: string, sideConversations = 0): Result<ZendeskSourceItem, ZendeskFailure> => Ok({ kind: 'TICKET', record: record(sourceId, createdAt, sideConversations) });
const cursor = (value: string, endOfStream = false): Result<ZendeskSourceItem, ZendeskFailure> => Ok({ kind: 'CURSOR', cursor: value, endOfStream });
const leftOut = (sourceId: string, reason: 'not_open' | 'unmapped_brand'): Result<ZendeskSourceItem, ZendeskFailure> => Ok({ kind: 'SKIPPED', sourceId, reason });

/** The items the source hands out, in order; it remembers how it was asked. */
class FakeSource {
  readonly asked: ZendeskReadOptions[] = [];
  constructor(private readonly items: Array<Result<ZendeskSourceItem, ZendeskFailure>>) {}

  async *read(options: ZendeskReadOptions): AsyncGenerator<Result<ZendeskSourceItem, ZendeskFailure>> {
    this.asked.push(options);
    for (const item of this.items) {
      await Promise.resolve();
      yield item;
    }
  }
}

type Answer = Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError> | Error;

/** The use case, played: each Zendesk id answers its scripted outcomes in order (the last again), `imported` by default. */
class FakeImporter {
  readonly executed: ImportHistoricalTicketCommand[] = [];
  readonly previewed: ImportHistoricalTicketCommand[] = [];
  readonly answers = new Map<string, Answer[]>();
  readonly previews = new Map<string, ImportHistoricalTicketPreview>();
  readonly imported = new Set<string>();
  readonly askedImported: Array<Pick<ImportedTicketRecord, 'system' | 'sourceId' | 'productId'>> = [];
  private next = 1;

  wasImported(ref: Pick<ImportedTicketRecord, 'system' | 'sourceId' | 'productId'>): Promise<boolean> {
    this.askedImported.push(ref);
    return Promise.resolve(this.imported.has(ref.sourceId));
  }

  execute(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError>> {
    this.executed.push(command);
    const scripted = this.answers.get(command.record.sourceId);
    const answer = scripted === undefined ? undefined : scripted.length > 1 ? scripted.shift() : scripted[0];
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(answer ?? Ok({ outcome: 'imported', ticketId: `t-${command.record.sourceId}`, number: `IBU-${this.next++}`, comments: 2, attachmentsSkipped: [] }));
  }

  preview(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketPreview, never>> {
    this.previewed.push(command);
    return Promise.resolve(Ok(this.previews.get(command.record.sourceId) ?? { outcome: 'would_import', comments: 2 }));
  }
}

describe('ZendeskImportRun (ADR-0078 §1, §5, §10)', () => {
  let importer_: FakeImporter;
  let logger: FakeAppLogger;
  const options = (override: Partial<ZendeskImportOptions> = {}): ZendeskImportOptions => ({ start: { cursor: 'c0' }, includeClosed: false, dryRun: false, actor: importer, correlationId: 'run-1', ...override });
  const runWith = (items: Array<Result<ZendeskSourceItem, ZendeskFailure>>, override: Partial<ZendeskImportOptions> = {}) => {
    const source = new FakeSource(items);
    return { source, report: new ZendeskImportRun({ source, importer: importer_, logger }).run(options(override)) };
  };

  beforeEach(() => {
    importer_ = new FakeImporter();
    logger = new FakeAppLogger();
  });

  it('reads the whole export, then imports its tickets oldest first so the new numbers follow creation, as the importer actor of the run', async () => {
    const { source, report } = runWith([ticket('30', '2026-03-01T00:00:00Z'), cursor('c1'), ticket('10', '2026-01-01T00:00:00Z'), ticket('20', '2026-01-01T00:00:00Z'), cursor('c2', true)], { includeClosed: true });
    const done = await report;
    expect(source.asked).toEqual([{ start: { cursor: 'c0' }, includeClosed: true, wasImported: expect.any(Function) }]);
    expect(importer_.executed.map((command) => [command.record.sourceId, command.actor, command.correlationId])).toEqual([
      ['10', importer, 'run-1'],
      ['20', importer, 'run-1'], // same instant: the lower Zendesk id first
      ['30', importer, 'run-1'],
    ]);
    expect(done.tickets.map((each) => [each.zendeskId, each.outcome, each.number])).toEqual([
      ['10', 'imported', 'IBU-1'],
      ['20', 'imported', 'IBU-2'],
      ['30', 'imported', 'IBU-3'],
    ]);
    expect(done).toMatchObject({ complete: true, cursor: 'c2', dryRun: false });
  });

  it('counts every outcome, the tickets the source left out by reason, the skipped files with their names and the side conversations', async () => {
    importer_.answers.set('2', [Ok({ outcome: 'updated', ticketId: 't-2', number: 'IBU-9', comments: 1, attachmentsSkipped: [{ commentSourceId: '77', fileName: SECRET_FILE, reason: 'too_large' }] })]);
    importer_.answers.set('3', [Ok({ outcome: 'skipped', ticketId: 't-3', number: 'IBU-8', reason: 'unchanged' })]);
    importer_.answers.set('4', [Ok({ outcome: 'rejected', reason: 'unknown_mailbox' })]);
    importer_.answers.set('5', [Ok({ outcome: 'rejected', reason: 'invalid_data', field: 'contact' })]);
    const done = await runWith([ticket('1', '2026-01-01T00:00:00Z', 2), ticket('2', '2026-01-02T00:00:00Z'), ticket('3', '2026-01-03T00:00:00Z', 1), ticket('4', '2026-01-04T00:00:00Z'), ticket('5', '2026-01-05T00:00:00Z'), leftOut('6', 'not_open'), leftOut('7', 'unmapped_brand'), cursor('c1', true)]).report;
    expect(done.counts).toEqual({
      read: 5,
      imported: 1,
      updated: 1,
      skipped: { unchanged: 1 },
      rejected: { unknown_mailbox: 1, invalid_data: 1 },
      leftOut: { not_open: 1, unmapped_brand: 1 },
      failed: 0,
      wouldImport: 0,
      wouldUpdate: 0,
    });
    expect(done.tickets).toEqual([
      { zendeskId: '1', outcome: 'imported', number: 'IBU-1', comments: 2, sideConversations: 2 },
      { zendeskId: '2', outcome: 'updated', number: 'IBU-9', comments: 1 },
      { zendeskId: '3', outcome: 'skipped', number: 'IBU-8', reason: 'unchanged', sideConversations: 1 },
      { zendeskId: '4', outcome: 'rejected', reason: 'unknown_mailbox' },
      { zendeskId: '5', outcome: 'rejected', reason: 'invalid_data', field: 'contact' },
      { zendeskId: '6', outcome: 'left_out', reason: 'not_open' },
      { zendeskId: '7', outcome: 'left_out', reason: 'unmapped_brand' },
    ]);
    expect(done.attachmentsSkipped).toEqual([{ zendeskId: '2', commentId: '77', fileName: SECRET_FILE, reason: 'too_large' }]);
    expect(done.sideConversations).toEqual({ tickets: 2, total: 3 });
  });

  it('logs counts and ids only: never an address, a subject or a file name (golden rule 7)', async () => {
    importer_.answers.set('2', [Ok({ outcome: 'imported', ticketId: 't-2', number: 'IBU-2', comments: 1, attachmentsSkipped: [{ commentSourceId: '77', fileName: SECRET_FILE, reason: 'unavailable' }] })]);
    importer_.answers.set('3', [Err(new ConcurrencyError('Ticket', 't-3'))]);
    await runWith([ticket('2', '2026-01-02T00:00:00Z'), ticket('3', '2026-01-03T00:00:00Z'), cursor('c1', true)]).report;
    const logged = JSON.stringify(logger.lines()) + JSON.stringify(logger.errors);
    for (const secret of [SECRET_EMAIL, SECRET_SUBJECT, SECRET_FILE, 'Jane Doe']) expect(logged).not.toContain(secret);
    expect(logger.infos.at(-1)).toMatchObject({ event: 'zendesk_import_finished', fields: { imported: 1, failed: 1, complete: false } });
  });

  it('runs a ticket again after a lost race or a stale write, and reports it failed once its attempts are spent', async () => {
    importer_.answers.set('1', [Err(new RequesterConflictError()), Ok({ outcome: 'imported', ticketId: 't-1', number: 'IBU-1', comments: 1, attachmentsSkipped: [] })]);
    importer_.answers.set('2', [Err(new ConcurrencyError('Ticket', 't-2'))]);
    const done = await runWith([ticket('1', '2026-01-01T00:00:00Z'), ticket('2', '2026-01-02T00:00:00Z'), cursor('c1', true)]).report;
    expect(importer_.executed.map((command) => command.record.sourceId)).toEqual(['1', '1', '2', '2', '2']);
    expect(done.tickets).toEqual([
      { zendeskId: '1', outcome: 'imported', number: 'IBU-1', comments: 1 },
      { zendeskId: '2', outcome: 'failed', error: 'CONCURRENT_MODIFICATION' },
    ]);
    expect(logger.warnings).toContainEqual({ event: 'zendesk_import_ticket_failed', fields: { zendeskId: '2', error: 'CONCURRENT_MODIFICATION' } });
  });

  describe('the cursor a new run resumes from (§10)', () => {
    it('advances to the last cursor when every ticket before it was handled, rejected and skipped ones included', async () => {
      importer_.answers.set('2', [Ok({ outcome: 'rejected', reason: 'unknown_team' })]);
      const done = await runWith([ticket('1', '2026-01-01T00:00:00Z'), cursor('c1'), ticket('2', '2026-01-02T00:00:00Z'), leftOut('3', 'not_open'), cursor('c2', true)]).report;
      expect(done).toMatchObject({ cursor: 'c2', complete: true });
    });

    it('stops at the cursor before the first ticket that failed, even though later tickets were imported', async () => {
      importer_.answers.set('2', [Err(new ConcurrencyError('Ticket', 't-2'))]);
      const done = await runWith([ticket('1', '2026-01-03T00:00:00Z'), cursor('c1'), ticket('2', '2026-01-02T00:00:00Z'), cursor('c2'), ticket('3', '2026-01-01T00:00:00Z'), cursor('c3', true)]).report;
      expect(done.tickets.map((each) => [each.zendeskId, each.outcome])).toEqual([
        ['3', 'imported'],
        ['2', 'failed'],
        ['1', 'imported'],
      ]);
      expect(done).toMatchObject({ cursor: 'c1', complete: false });
    });

    it('stops the imports at a fault that is not a business outcome (the database went away), keeps the cursor before it, and reports the rest as not attempted', async () => {
      importer_.answers.set('2', [Object.assign(new Error('connection closed by mongodb://admin:hunter2@db'), { name: 'MongoNetworkError' })]);
      const done = await runWith([ticket('1', '2026-01-01T00:00:00Z'), cursor('c1'), ticket('2', '2026-01-02T00:00:00Z'), ticket('3', '2026-01-03T00:00:00Z'), cursor('c2', true)]).report;
      expect(done.tickets).toEqual([
        { zendeskId: '1', outcome: 'imported', number: 'IBU-1', comments: 2 },
        { zendeskId: '2', outcome: 'failed', error: 'MongoNetworkError' },
        { zendeskId: '3', outcome: 'not_attempted' },
      ]);
      expect(done).toMatchObject({ cursor: 'c1', complete: false });
      expect(JSON.stringify(logger.errors)).not.toContain('hunter2');
    });

    it('keeps the last cursor it reached when the source fails mid-way, imports what it read, and reports the failure', async () => {
      const failure: ZendeskFailure = { kind: 'UNAVAILABLE', endpoint: 'ticket_comments', status: 503 };
      const done = await runWith([ticket('1', '2026-01-01T00:00:00Z'), cursor('c1'), ticket('2', '2026-01-02T00:00:00Z'), Err(failure)]).report;
      expect(importer_.executed.map((command) => command.record.sourceId)).toEqual(['1', '2']);
      expect(done).toMatchObject({ cursor: 'c1', complete: false, sourceFailure: failure });
    });

    it('has no cursor when the export handed none out', async () => {
      const done = await runWith([ticket('1', '2026-01-01T00:00:00Z'), Err({ kind: 'UNAUTHORIZED', endpoint: 'incremental_tickets', status: 401 })]).report;
      expect(done.cursor).toBeUndefined();
      expect(done.complete).toBe(false);
    });

    it('is not complete when the export was not read to its end', async () => {
      expect(await runWith([ticket('1', '2026-01-01T00:00:00Z'), cursor('c1', false)]).report).toMatchObject({ cursor: 'c1', complete: false });
    });
  });

  // ADR-0078 §1, §10: solved or closed tickets are read, without --include-closed, only to refresh the ones an earlier pass imported.
  describe('a ticket solved or closed in Zendesk', () => {
    it('lets the source ask the use case whether an earlier pass imported it, as a Zendesk ticket of its product', async () => {
      importer_.imported.add('8');
      const { source, report } = runWith([cursor('c1', true)]);
      await report;
      const asked = source.asked[0]?.wasImported;
      expect(await asked?.({ productId: 'p-1', sourceId: '8' })).toBe(true);
      expect(await asked?.({ productId: 'p-1', sourceId: '9' })).toBe(false);
      expect(importer_.askedImported).toEqual([
        { system: 'ZENDESK', productId: 'p-1', sourceId: '8' },
        { system: 'ZENDESK', productId: 'p-1', sourceId: '9' },
      ]);
    });

    it('reports as left out (not open) a refresh-only ticket the use case found never imported, and still moves the cursor past it', async () => {
      importer_.answers.set('2', [Ok({ outcome: 'left_out', reason: 'not_imported' })]);
      importer_.answers.set('3', [Ok({ outcome: 'skipped', ticketId: 't-3', number: 'IBU-3', reason: 'open_escalations' })]);
      const done = await runWith([ticket('1', '2026-01-01T00:00:00Z'), ticket('2', '2026-01-02T00:00:00Z'), ticket('3', '2026-01-03T00:00:00Z'), cursor('c1', true)]).report;
      expect(done.tickets).toEqual([
        { zendeskId: '1', outcome: 'imported', number: 'IBU-1', comments: 2 },
        { zendeskId: '2', outcome: 'left_out', reason: 'not_open' },
        { zendeskId: '3', outcome: 'skipped', number: 'IBU-3', reason: 'open_escalations' },
      ]);
      expect(done).toMatchObject({ cursor: 'c1', complete: true, counts: { read: 3, imported: 1, leftOut: { not_open: 1 }, skipped: { open_escalations: 1 } } });
    });

    it('says the same in a dry run', async () => {
      importer_.previews.set('2', { outcome: 'left_out', reason: 'not_imported' });
      const done = await runWith([ticket('2', '2026-01-02T00:00:00Z'), cursor('c1', true)], { dryRun: true }).report;
      expect(done.tickets).toEqual([{ zendeskId: '2', outcome: 'left_out', reason: 'not_open' }]);
      expect(done.counts.leftOut).toEqual({ not_open: 1 });
    });
  });

  describe('a dry run', () => {
    it('previews every ticket instead of importing it, and says what would happen to each', async () => {
      importer_.previews.set('2', { outcome: 'would_update', ticketId: 't-2', number: 'IBU-4', comments: 3 });
      importer_.previews.set('3', { outcome: 'rejected', reason: 'requester_without_email' });
      const done = await runWith([ticket('1', '2026-01-01T00:00:00Z'), ticket('2', '2026-01-02T00:00:00Z'), ticket('3', '2026-01-03T00:00:00Z'), cursor('c1', true)], { dryRun: true }).report;
      expect(importer_.executed).toEqual([]);
      expect(importer_.previewed.map((command) => command.record.sourceId)).toEqual(['1', '2', '3']);
      expect(done.tickets).toEqual([
        { zendeskId: '1', outcome: 'would_import', comments: 2 },
        { zendeskId: '2', outcome: 'would_update', number: 'IBU-4', comments: 3 },
        { zendeskId: '3', outcome: 'rejected', reason: 'requester_without_email' },
      ]);
      expect(done).toMatchObject({ dryRun: true, cursor: 'c1', complete: true, counts: { wouldImport: 1, wouldUpdate: 1, rejected: { requester_without_email: 1 } } });
    });
  });
});
