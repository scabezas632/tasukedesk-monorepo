import { describe, expect, it } from 'vitest';
import { InMemoryZendeskImportItemRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { EMPTY_ZENDESK_IMPORT_RUN_COUNTERS } from '../../../domain/zendesk-import-run.js';
import type { ZendeskImportRunSnapshot } from '../../../domain/zendesk-import-run.js';
import type { ZendeskImportItemReader } from '../../../application/ports/zendesk-import-item.repository.js';
import { buildZendeskImportReport, streamZendeskImportReportCsv, streamZendeskImportReportJson } from '../zendesk-import.report.js';

const RUN = '00000000-0000-7000-8000-0000000000c1';
const run = (overrides: Partial<ZendeskImportRunSnapshot> = {}): ZendeskImportRunSnapshot => ({
  id: RUN,
  version: 9,
  dryRun: false,
  includeClosed: false,
  start: { kind: 'CURSOR', cursor: 'c0' },
  createdSince: null,
  cursor: 'c3',
  state: 'COMPLETED',
  phase: 'IMPORTING',
  counters: { ...EMPTY_ZENDESK_IMPORT_RUN_COUNTERS, collected: 3, imported: 1, leftOut: { deleted: 1 }, failed: 0, sideConversations: 1 },
  startedBy: { kind: 'SYSTEM' },
  cancelRequested: false,
  queuedAt: new Date('2026-10-23T12:00:00Z'),
  startedAt: new Date('2026-10-23T12:00:00Z'),
  finishedAt: new Date('2026-10-23T12:05:00Z'),
  lastProgressAt: new Date('2026-10-23T12:05:00Z'),
  failureReason: null,
  ...overrides,
});

/** ADR-0079 §5: the operator's report of a run, from its counters and its items read a page at a time. */
describe('buildZendeskImportReport', () => {
  const items = async (): Promise<InMemoryZendeskImportItemRepository> => {
    const repository = new InMemoryZendeskImportItemRepository();
    const open = { zendeskStatus: 'open', onlyIfImported: false };
    await repository.addCollected(RUN, [
      { zendeskId: '1', createdAt: new Date('2026-09-01T10:00:00Z'), ...open },
      { zendeskId: '2', createdAt: new Date('2026-09-02T10:00:00Z'), ...open, leftOut: 'deleted' },
      { zendeskId: '3', createdAt: new Date('2026-09-03T10:00:00Z'), ...open },
    ]);
    await repository.recordResult(RUN, '1', { outcome: 'imported', number: 'IBU-1', comments: 2, sideConversations: 3, attachmentsSkipped: [{ commentId: '51', fileName: 'a.png', reason: 'too_large' }] });
    return repository;
  };

  it('reads every item across pages, in order, and counts what the run did not reach as failed', async () => {
    const report = await buildZendeskImportReport(run({ state: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' }), await items(), 1);

    expect(report.tickets).toEqual([
      { zendeskId: '1', outcome: 'imported', number: 'IBU-1', comments: 2, sideConversations: 3 },
      { zendeskId: '2', outcome: 'left_out', reason: 'deleted' },
      { zendeskId: '3', outcome: 'not_attempted' },
    ]);
    expect(report).toMatchObject({ runId: RUN, state: 'FAILED', failureReason: 'RETRIES_EXHAUSTED', complete: false, counts: { read: 3, imported: 1, leftOut: { deleted: 1 }, failed: 1 }, sideConversations: { tickets: 1, total: 3 } });
    expect(report.attachmentsSkipped).toEqual([{ zendeskId: '1', commentId: '51', fileName: 'a.png', reason: 'too_large' }]);
    expect(report).not.toHaveProperty('cursor');
  });

  // ADR-0079 «Actualización (2026-10-25)»: tickets of an unmapped brand or created before the cutoff have no row, but the totals count them.
  it('counts in its totals the left out tickets that have no row, and names the cutoff of the run', async () => {
    const counters = { ...EMPTY_ZENDESK_IMPORT_RUN_COUNTERS, collected: 5, imported: 1, leftOut: { deleted: 1, unmapped_brand: 2, created_before_start: 1 } };
    const report = await buildZendeskImportReport(run({ counters, createdSince: new Date('2025-06-01T00:00:00Z') }), await items());

    expect(report.tickets.map((ticket) => ticket.zendeskId)).toEqual(['1', '2', '3']);
    expect(report).toMatchObject({ createdSince: '2025-06-01T00:00:00.000Z', counts: { read: 5, leftOut: { deleted: 1, unmapped_brand: 2, created_before_start: 1 } } });
    expect(await buildZendeskImportReport(run(), await items())).not.toHaveProperty('createdSince');
  });

  it('hands out the cursor only for a complete run', async () => {
    const repository = new InMemoryZendeskImportItemRepository();
    expect(await buildZendeskImportReport(run(), repository)).toMatchObject({ complete: true, cursor: 'c3' });
    expect(await buildZendeskImportReport(run({ counters: { ...EMPTY_ZENDESK_IMPORT_RUN_COUNTERS, failed: 1 } }), repository)).not.toHaveProperty('cursor');
  });
});

/** ADR-0079 §5: the report downloaded from the panel, streamed a page at a time: the JSON of the command, or a CSV. */
describe('the streamed report', () => {
  const sourceOf = (snapshot: ZendeskImportRunSnapshot, reader: ZendeskImportItemReader) => ({
    run: snapshot,
    async *pages(pageSize: number) {
      for (let page = await reader.listAfter(RUN, undefined, pageSize); page.length > 0; ) {
        yield page;
        const last = page.at(-1);
        page = last === undefined || page.length < pageSize ? [] : await reader.listAfter(RUN, last, pageSize);
      }
    },
  });
  const collect = async (chunks: AsyncIterable<string>): Promise<string> => {
    let text = '';
    for await (const chunk of chunks) text += chunk;
    return text;
  };
  const items = async (): Promise<InMemoryZendeskImportItemRepository> => {
    const repository = new InMemoryZendeskImportItemRepository();
    const open = { zendeskStatus: 'open', onlyIfImported: false };
    await repository.addCollected(RUN, [
      { zendeskId: '1', createdAt: new Date('2026-09-01T10:00:00Z'), ...open },
      { zendeskId: '2', createdAt: new Date('2026-09-02T10:00:00Z'), ...open },
      { zendeskId: '3', createdAt: new Date('2026-09-03T10:00:00Z'), ...open },
    ]);
    await repository.recordResult(RUN, '1', { outcome: 'imported', number: 'IBU-1', comments: 2, sideConversations: 3, attachmentsSkipped: [{ commentId: '51', fileName: '=cmd|"x",1.png', reason: 'too_large' }, { commentId: '52', fileName: 'b.pdf', reason: 'type_not_allowed' }] });
    await repository.recordResult(RUN, '2', { outcome: 'rejected', reason: 'invalid_ticket', field: 'subject' });
    return repository;
  };

  it.each([
    ['a complete run', run({ counters: { ...EMPTY_ZENDESK_IMPORT_RUN_COUNTERS, collected: 3, imported: 1, rejected: { invalid_ticket: 1 } } })],
    ['a failed run', run({ state: 'FAILED', failureReason: 'ZENDESK_UNAVAILABLE' })],
    ['a run with a created-since cutoff', run({ createdSince: new Date('2025-06-01T00:00:00Z'), counters: { ...EMPTY_ZENDESK_IMPORT_RUN_COUNTERS, collected: 9, leftOut: { created_before_start: 6 } } })],
  ])('streams the JSON of %s with the same content as the command\'s report', async (_, snapshot) => {
    const repository = await items();

    const streamed: unknown = JSON.parse(await collect(streamZendeskImportReportJson(sourceOf(snapshot, repository), 1)));

    expect(streamed).toEqual(JSON.parse(JSON.stringify(await buildZendeskImportReport(snapshot, repository))));
  });

  it('streams a CSV with one row per ticket and one per file that was not imported right after it, quoted, never running as a formula', async () => {
    const csv = await collect(streamZendeskImportReportCsv(sourceOf(run(), await items()), 2));

    expect(csv.split('\r\n')).toEqual([
      'zendeskId,number,outcome,reason,field,comments,commentId,fileName',
      '1,IBU-1,imported,,,2,,',
      `1,,attachment_skipped,too_large,,,51,"'=cmd|""x"",1.png"`,
      '1,,attachment_skipped,type_not_allowed,,,52,b.pdf',
      '2,,rejected,invalid_ticket,subject,,,',
      '3,,not_attempted,,,,,',
      '',
    ]);
  });
});
