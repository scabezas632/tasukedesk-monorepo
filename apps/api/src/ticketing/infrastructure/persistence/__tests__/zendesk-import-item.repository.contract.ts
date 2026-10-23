import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CollectedZendeskTicket, ZendeskImportItemRepository } from '../../../application/ports/zendesk-import-item.repository.js';

export interface ZendeskImportItemRepositoryWorld {
  readonly repository: ZendeskImportItemRepository;
  reset(): Promise<void>;
}

const RUN = '00000000-0000-7000-8000-0000000000a1';
const OTHER_RUN = '00000000-0000-7000-8000-0000000000a2';
const at = (iso: string): Date => new Date(iso);
const open = (zendeskId: string, createdAt: string, overrides: Partial<CollectedZendeskTicket> = {}): CollectedZendeskTicket => ({ zendeskId, createdAt: at(createdAt), zendeskStatus: 'open', onlyIfImported: false, ...overrides });

/** The suite both the in-memory and the Mongo item repository must pass (ADR-0079 §4). */
export function zendeskImportItemRepositoryContract(make: () => Promise<ZendeskImportItemRepositoryWorld>): void {
  let world: ZendeskImportItemRepositoryWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('stores the tickets of a page as pending items, and those left out with their reason', async () => {
    const stored = await world.repository.addCollected(RUN, [open('101', '2026-09-01T10:00:00Z'), open('102', '2026-09-02T10:00:00Z', { zendeskStatus: 'deleted', leftOut: 'deleted' })]);
    expect(stored.map((ticket) => ticket.zendeskId)).toEqual(['101', '102']);
    expect(await world.repository.find(RUN, '101')).toEqual({ runId: RUN, zendeskId: '101', createdAt: at('2026-09-01T10:00:00Z'), zendeskStatus: 'open', onlyIfImported: false, outcome: 'pending', attachmentsSkipped: [] });
    expect(await world.repository.find(RUN, '102')).toMatchObject({ outcome: 'left_out', reason: 'deleted', zendeskStatus: 'deleted' });
  });

  it('leaves an item it has already as it is: a page read again stores nothing, and keeps a recorded outcome', async () => {
    await world.repository.addCollected(RUN, [open('101', '2026-09-01T10:00:00Z')]);
    expect(await world.repository.recordResult(RUN, '101', { outcome: 'imported', number: 'IBU-1', comments: 2 })).toBe(true);
    const again = await world.repository.addCollected(RUN, [open('101', '2026-09-01T10:00:00Z', { zendeskStatus: 'solved', onlyIfImported: true }), open('103', '2026-09-03T10:00:00Z')]);
    expect(again.map((ticket) => ticket.zendeskId)).toEqual(['103']);
    expect(await world.repository.find(RUN, '101')).toMatchObject({ outcome: 'imported', number: 'IBU-1', zendeskStatus: 'open', onlyIfImported: false });
  });

  it('hands out the pending items oldest first, then by Zendesk id as a number, up to the limit, of that run only', async () => {
    await world.repository.addCollected(RUN, [
      open('300', '2026-09-03T10:00:00Z'),
      open('10', '2026-09-02T10:00:00Z'),
      open('9', '2026-09-02T10:00:00Z', { onlyIfImported: true, zendeskStatus: 'closed' }),
      open('1', '2026-09-01T10:00:00Z', { leftOut: 'unmapped_brand' }),
      open('50', '2026-09-04T10:00:00Z'),
    ]);
    await world.repository.addCollected(OTHER_RUN, [open('2', '2026-08-01T10:00:00Z')]);
    expect((await world.repository.nextPending(RUN, 3)).map((item) => item.zendeskId)).toEqual(['9', '10', '300']);
    expect((await world.repository.nextPending(RUN, 3))[0]).toMatchObject({ runId: RUN, onlyIfImported: true, zendeskStatus: 'closed', outcome: 'pending' });
    await world.repository.recordResult(RUN, '9', { outcome: 'left_out', reason: 'not_open' });
    expect((await world.repository.nextPending(RUN, 10)).map((item) => item.zendeskId)).toEqual(['10', '300', '50']);
  });

  it('records the result of a pending item once, with its report facts and the files that were not imported', async () => {
    await world.repository.addCollected(RUN, [open('101', '2026-09-01T10:00:00Z'), open('102', '2026-09-01T11:00:00Z')]);
    const files = [{ commentId: '5001', fileName: 'invoice.pdf', reason: 'too_large' as const }];
    expect(await world.repository.recordResult(RUN, '101', { outcome: 'updated', number: 'IBU-7', comments: 1, sideConversations: 2, attachmentsSkipped: files })).toBe(true);
    expect(await world.repository.recordResult(RUN, '101', { outcome: 'failed', error: 'CONCURRENT_MODIFICATION' })).toBe(false);
    expect(await world.repository.recordResult(RUN, '102', { outcome: 'rejected', reason: 'invalid_ticket', field: 'createdAt' })).toBe(true);
    expect(await world.repository.recordResult(RUN, '999', { outcome: 'failed', error: 'X' })).toBe(false);
    expect(await world.repository.find(RUN, '101')).toMatchObject({ outcome: 'updated', number: 'IBU-7', comments: 1, sideConversations: 2, attachmentsSkipped: files });
    expect(await world.repository.find(RUN, '102')).toMatchObject({ outcome: 'rejected', reason: 'invalid_ticket', field: 'createdAt', attachmentsSkipped: [] });
    expect(await world.repository.find(OTHER_RUN, '101')).toBeUndefined();
  });

  it('never shows an item of another organization (ADR-0030)', async () => {
    await world.repository.addCollected(RUN, [open('101', '2026-09-01T10:00:00Z')]);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await world.repository.find(RUN, '101')).toBeUndefined();
      expect(await world.repository.nextPending(RUN, 10)).toEqual([]);
      expect(await world.repository.recordResult(RUN, '101', { outcome: 'failed', error: 'X' })).toBe(false);
      expect((await world.repository.addCollected(RUN, [open('101', '2026-09-01T10:00:00Z')])).map((ticket) => ticket.zendeskId)).toEqual(['101']);
    });
    expect(await world.repository.find(RUN, '101')).toMatchObject({ outcome: 'pending' });
  });
}
