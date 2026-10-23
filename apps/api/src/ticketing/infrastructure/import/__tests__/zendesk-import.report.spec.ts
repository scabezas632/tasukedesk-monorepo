import { describe, expect, it } from 'vitest';
import { InMemoryZendeskImportItemRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { EMPTY_ZENDESK_IMPORT_RUN_COUNTERS } from '../../../domain/zendesk-import-run.js';
import type { ZendeskImportRunSnapshot } from '../../../domain/zendesk-import-run.js';
import { buildZendeskImportReport } from '../zendesk-import.report.js';

const RUN = '00000000-0000-7000-8000-0000000000c1';
const run = (overrides: Partial<ZendeskImportRunSnapshot> = {}): ZendeskImportRunSnapshot => ({
  id: RUN,
  version: 9,
  dryRun: false,
  includeClosed: false,
  start: { kind: 'CURSOR', cursor: 'c0' },
  cursor: 'c3',
  state: 'COMPLETED',
  phase: 'IMPORTING',
  counters: { ...EMPTY_ZENDESK_IMPORT_RUN_COUNTERS, collected: 3, imported: 1, leftOut: { deleted: 1 }, failed: 0, sideConversations: 1 },
  startedBy: { kind: 'SYSTEM' },
  cancelRequested: false,
  queuedAt: new Date('2026-10-23T12:00:00Z'),
  startedAt: new Date('2026-10-23T12:00:00Z'),
  finishedAt: new Date('2026-10-23T12:05:00Z'),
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

  it('hands out the cursor only for a complete run', async () => {
    const repository = new InMemoryZendeskImportItemRepository();
    expect(await buildZendeskImportReport(run(), repository)).toMatchObject({ complete: true, cursor: 'c3' });
    expect(await buildZendeskImportReport(run({ counters: { ...EMPTY_ZENDESK_IMPORT_RUN_COUNTERS, failed: 1 } }), repository)).not.toHaveProperty('cursor');
  });
});
