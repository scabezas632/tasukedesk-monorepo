import { describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { SystemNoticeLog, SystemNoticeQuota } from '../../../application/ports/system-notice.log.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const AT = new Date('2026-10-12T12:00:00.000Z');
let next = 0x100;
const anId = (): string => `00000000-0000-7000-8000-${(next++).toString(16).padStart(12, '0')}`;

/** ADR-0050 §4.4, ADR-0035 §3: one notice per ticket and kind; only a PENDING one moves. Run against the in-memory log and the Mongo one. */
export function systemNoticeLogContract(make: () => Promise<SystemNoticeLog>): void {
  describe('SystemNoticeLog contract', () => {
    it('opens one record per ticket and kind: a second open answers the first, whatever id it brings', async () => {
      const log = await make();
      const ticketId = anId();
      const first = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT });
      expect(first).toMatchObject({ ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, status: 'PENDING', reason: null, admitted: false, handedOver: 0, createdAt: AT });
      const again = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: new Date(AT.getTime() + 1000) });
      expect(again).toEqual(first);
      const other = await log.open({ id: anId(), ticketId, kind: 'NOT_SUPPORT', productId: PRODUCT, at: AT });
      expect(other.id).not.toBe(first.id);
    });

    it('counts the hand-overs, marks the admission and settles once: a settled record never moves again', async () => {
      const log = await make();
      const ticketId = anId();
      const record = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT });
      expect(await log.admit(record.id)).toBe(true);
      expect(await log.handOver(record.id)).toBe(true);
      expect(await log.handOver(record.id)).toBe(true);
      expect(await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT })).toMatchObject({ admitted: true, handedOver: 2, status: 'PENDING' });

      expect(await log.settle(record.id, { status: 'FAILED', reason: 'RETRIES_EXHAUSTED', at: AT })).toBe(true);
      expect(await log.settle(record.id, { status: 'SENT', at: AT })).toBe(false);
      expect(await log.handOver(record.id)).toBe(false);
      expect(await log.admit(record.id)).toBe(false);
      expect(await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT })).toMatchObject({ status: 'FAILED', reason: 'RETRIES_EXHAUSTED' });
    });

    it('keeps the skip reason of a notice that did not leave', async () => {
      const log = await make();
      const ticketId = anId();
      const record = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT });
      expect(await log.settle(record.id, { status: 'SKIPPED', reason: 'RATE_LIMITED', at: AT })).toBe(true);
      expect(await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT })).toMatchObject({ status: 'SKIPPED', reason: 'RATE_LIMITED' });
    });

    it('never sees the notices of another organization', async () => {
      const log = await make();
      const ticketId = anId();
      const mine = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT });
      expect(await log.settle(mine.id, { status: 'SENT', at: AT })).toBe(true);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT })).toMatchObject({ status: 'PENDING' });
        expect(await log.settle(mine.id, { status: 'FAILED', reason: 'RETRIES_EXHAUSTED', at: AT })).toBe(false);
      });
    });
  });
}

/** ADR-0050 §4.5: at most `limit` per recipient, product and kind in the window, counted in one step. Run against the in-memory quota and the Mongo one. */
export function systemNoticeQuotaContract(make: (options: { readonly limit: number; readonly windowMs: number }) => Promise<SystemNoticeQuota>): void {
  describe('SystemNoticeQuota contract', () => {
    const DAY = 24 * 3_600_000;
    const at = (minutes: number): Date => new Date(AT.getTime() + minutes * 60_000);

    it('admits up to the limit within the window, then refuses until the oldest leaves it', async () => {
      const quota = await make({ limit: 3, windowMs: DAY });
      const ask = (minutes: number) => quota.admit({ productId: PRODUCT, kind: 'ACKNOWLEDGEMENT', recipient: 'jane@example.org', at: at(minutes) });
      expect([await ask(0), await ask(10), await ask(20), await ask(30)]).toEqual([true, true, true, false]);
      expect(await ask(24 * 60 - 1)).toBe(false);
      expect(await ask(24 * 60 + 1)).toBe(true); // the first left the window
      expect(await ask(24 * 60 + 2)).toBe(false);
    });

    it('counts each product, kind and address apart, the address in any letter case as one', async () => {
      const quota = await make({ limit: 1, windowMs: DAY });
      expect(await quota.admit({ productId: PRODUCT, kind: 'ACKNOWLEDGEMENT', recipient: 'jane@example.org', at: AT })).toBe(true);
      expect(await quota.admit({ productId: PRODUCT, kind: 'ACKNOWLEDGEMENT', recipient: 'Jane@Example.org', at: AT })).toBe(false);
      expect(await quota.admit({ productId: OTHER_PRODUCT, kind: 'ACKNOWLEDGEMENT', recipient: 'jane@example.org', at: AT })).toBe(true);
      expect(await quota.admit({ productId: PRODUCT, kind: 'NOT_SUPPORT', recipient: 'jane@example.org', at: AT })).toBe(true);
      expect(await quota.admit({ productId: PRODUCT, kind: 'ACKNOWLEDGEMENT', recipient: 'bo@example.org', at: AT })).toBe(true);
    });

    it('admits exactly the limit when several replicas ask at once', async () => {
      const quota = await make({ limit: 3, windowMs: DAY });
      const answers = await Promise.all(Array.from({ length: 8 }, () => quota.admit({ productId: PRODUCT, kind: 'ACKNOWLEDGEMENT', recipient: 'race@example.org', at: AT })));
      expect(answers.filter(Boolean)).toHaveLength(3);
    });
  });
}
