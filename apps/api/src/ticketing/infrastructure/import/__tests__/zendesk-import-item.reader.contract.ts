import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CollectedZendeskTicket, ZendeskImportItemCleanup, ZendeskImportItemReader, ZendeskImportItemRepository } from '../../../application/ports/zendesk-import-item.repository.js';

export interface ZendeskImportItemReaderWorld {
  readonly repository: ZendeskImportItemRepository;
  readonly reader: ZendeskImportItemReader;
  readonly cleanup: ZendeskImportItemCleanup;
  reset(): Promise<void>;
}

const RUN = '00000000-0000-7000-8000-0000000000b1';
const OTHER_RUN = '00000000-0000-7000-8000-0000000000b2';
const open = (zendeskId: string, createdAt: string, overrides: Partial<CollectedZendeskTicket> = {}): CollectedZendeskTicket => ({ zendeskId, createdAt: new Date(createdAt), zendeskStatus: 'open', onlyIfImported: false, ...overrides });

/** The suite both the in-memory and the Mongo reader of the items of a run must pass (ADR-0079 §5: the report of a run). */
export function zendeskImportItemReaderContract(make: () => Promise<ZendeskImportItemReaderWorld>): void {
  let world: ZendeskImportItemReaderWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    // Same creation time for 9 and 10: Zendesk's number breaks the tie, as a number (10 after 9).
    await world.repository.addCollected(RUN, [open('10', '2026-09-02T10:00:00Z'), open('9', '2026-09-02T10:00:00Z', { leftOut: 'deleted', zendeskStatus: 'deleted' }), open('7', '2026-09-03T10:00:00Z'), open('8', '2026-09-01T10:00:00Z')]);
    await world.repository.recordResult(RUN, '8', { outcome: 'imported', number: 'IBU-1', comments: 2, attachmentsSkipped: [{ commentId: '5001', fileName: 'invoice.png', reason: 'too_large' }] });
    await world.repository.addCollected(OTHER_RUN, [open('11', '2026-09-01T09:00:00Z')]);
  });

  it('lists every item of the run in the order of the import, with its outcome and facts, a page at a time', async () => {
    const first = await world.reader.listAfter(RUN, undefined, 2);
    expect(first.map((item) => [item.zendeskId, item.outcome])).toEqual([
      ['8', 'imported'],
      ['9', 'left_out'],
    ]);
    expect(first[0]).toMatchObject({ runId: RUN, number: 'IBU-1', comments: 2, attachmentsSkipped: [{ commentId: '5001', fileName: 'invoice.png', reason: 'too_large' }] });
    expect(first[1]).toMatchObject({ reason: 'deleted' });
    const last = first[1] as (typeof first)[number];
    const second = await world.reader.listAfter(RUN, { createdAt: last.createdAt, zendeskId: last.zendeskId }, 2);
    expect(second.map((item) => [item.zendeskId, item.outcome])).toEqual([
      ['10', 'pending'],
      ['7', 'pending'],
    ]);
    expect(await world.reader.listAfter(RUN, { createdAt: new Date('2026-09-03T10:00:00Z'), zendeskId: '7' }, 2)).toEqual([]);
  });

  it('pages on ids beyond the precision of a JavaScript number without skipping or repeating one', async () => {
    const [low, high] = ['12345678901234567', '12345678901234568'];
    await world.repository.addCollected(RUN, [open(high, '2026-09-04T10:00:00Z'), open(low, '2026-09-04T10:00:00Z')]);
    const page = await world.reader.listAfter(RUN, { createdAt: new Date('2026-09-03T10:00:00Z'), zendeskId: '7' }, 1);
    expect(page.map((item) => item.zendeskId)).toEqual([low]);
    expect((await world.reader.listAfter(RUN, { createdAt: new Date('2026-09-04T10:00:00Z'), zendeskId: low }, 5)).map((item) => item.zendeskId)).toEqual([high]);
  });

  it('lists only the items of one outcome, and of one reason within it, in the same order and pages', async () => {
    await world.repository.addCollected(RUN, [open('12', '2026-09-04T10:00:00Z', { leftOut: 'unmapped_brand' }), open('13', '2026-09-05T10:00:00Z', { leftOut: 'deleted' })]);

    expect((await world.reader.listAfter(RUN, undefined, 10, { outcome: 'pending' })).map((item) => item.zendeskId)).toEqual(['10', '7']);
    const leftOut = await world.reader.listAfter(RUN, undefined, 1, { outcome: 'left_out' });
    expect(leftOut.map((item) => item.zendeskId)).toEqual(['9']);
    const next = leftOut[0] as (typeof leftOut)[number];
    expect((await world.reader.listAfter(RUN, { createdAt: next.createdAt, zendeskId: next.zendeskId }, 10, { outcome: 'left_out' })).map((item) => item.zendeskId)).toEqual(['12', '13']);
    expect((await world.reader.listAfter(RUN, undefined, 10, { outcome: 'left_out', reason: 'deleted' })).map((item) => item.zendeskId)).toEqual(['9', '13']);
    expect(await world.reader.listAfter(RUN, undefined, 10, { outcome: 'failed' })).toEqual([]);
  });

  it('deletes the items of the given runs a batch at a time, and says whether the organization has any left (ADR-0079 §7)', async () => {
    expect(await world.cleanup.deleteOfRuns([RUN], 3)).toBe(3);
    expect(await world.reader.listAfter(RUN, undefined, 10)).toHaveLength(1);
    expect(await inTenant(OTHER_TENANT_ID, () => world.cleanup.deleteOfRuns([RUN, OTHER_RUN], 10))).toBe(0);
    expect(await world.cleanup.deleteOfRuns([RUN, OTHER_RUN], 10)).toBe(2);
    expect(await world.cleanup.any()).toBe(false);
    expect(await world.cleanup.deleteOfRuns([RUN], 10)).toBe(0);
  });

  it('lists nothing of another organization', async () => {
    expect(await inTenant(OTHER_TENANT_ID, () => world.reader.listAfter(RUN, undefined, 10))).toEqual([]);
  });
}
