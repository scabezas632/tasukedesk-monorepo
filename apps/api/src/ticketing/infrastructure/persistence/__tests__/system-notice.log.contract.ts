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
      expect(first).toMatchObject({ ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, status: 'PENDING', reason: null, admitted: false, handedOver: 0, waitingSince: null, createdAt: AT });
      const again = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: new Date(AT.getTime() + 1000) });
      expect(again).toEqual(first);
      const other = await log.open({ id: anId(), ticketId, kind: 'NOT_SUPPORT', productId: PRODUCT, at: AT });
      expect(other.id).not.toBe(first.id);
    });

    it('opens one record per ticket, kind and window (ADR-0053 §5): the same window answers the first, another window opens its own', async () => {
      const log = await make();
      const ticketId = anId();
      const [windowA, windowB] = [anId(), anId()];
      const first = await log.open({ id: anId(), ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at: AT, windowKey: windowA });
      expect(first).toMatchObject({ ticketId, kind: 'ESCALATION_NOTICE', windowKey: windowA, status: 'PENDING' });
      expect(await log.open({ id: anId(), ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at: AT, windowKey: windowA })).toEqual(first);
      const second = await log.open({ id: anId(), ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at: AT, windowKey: windowB });
      expect(second).toMatchObject({ windowKey: windowB, status: 'PENDING' });
      expect(second.id).not.toBe(first.id);
      expect((await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT })).windowKey).toBeNull();
    });

    it('keeps the rule of an automation notice with its record (ADR-0085 §3): a second open keeps the first\'s rule, the other kinds name none', async () => {
      const log = await make();
      const ticketId = anId();
      const [key, rule] = [anId(), anId()];
      const first = await log.open({ id: anId(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: AT, windowKey: key, ruleId: rule });
      expect(first).toMatchObject({ kind: 'AUTOMATION_NOTICE', windowKey: key, ruleId: rule, status: 'PENDING' });
      expect(await log.open({ id: anId(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: AT, windowKey: key, ruleId: anId() })).toEqual(first);
      expect((await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT })).ruleId).toBeNull();
    });

    it('answers when a kind of notice last left for a ticket: only SENT records count, the latest one', async () => {
      const log = await make();
      const ticketId = anId();
      expect(await log.lastSentAt(ticketId, 'ESCALATION_NOTICE')).toBeUndefined();
      const skipped = await log.open({ id: anId(), ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at: AT, windowKey: anId() });
      await log.settle(skipped.id, { status: 'SKIPPED', reason: 'WINDOW_CLOSED', at: AT });
      const acknowledged = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT });
      await log.settle(acknowledged.id, { status: 'SENT', at: AT });
      expect(await log.lastSentAt(ticketId, 'ESCALATION_NOTICE')).toBeUndefined();

      const later = new Date(AT.getTime() + 3_600_000);
      for (const at of [AT, later]) {
        const sent = await log.open({ id: anId(), ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at, windowKey: anId() });
        await log.settle(sent.id, { status: 'SENT', at });
      }
      expect(await log.lastSentAt(ticketId, 'ESCALATION_NOTICE')).toEqual(later);
      expect(await log.lastSentAt(anId(), 'ESCALATION_NOTICE')).toBeUndefined();
    });

    it('tells whether another notice of a kind for a ticket may have left unanswered (pending and handed over)', async () => {
      const log = await make();
      const ticketId = anId();
      const first = await log.open({ id: anId(), ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at: AT, windowKey: anId() });
      const second = await log.open({ id: anId(), ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at: AT, windowKey: anId() });
      expect(await log.uncertainOther(ticketId, 'ESCALATION_NOTICE', second.id, AT)).toBe(false);
      await log.handOver(first.id);
      expect(await log.uncertainOther(ticketId, 'ESCALATION_NOTICE', second.id, AT)).toBe(true);
      expect(await log.uncertainOther(ticketId, 'ESCALATION_NOTICE', first.id, AT)).toBe(false);
      expect(await log.uncertainOther(ticketId, 'ACKNOWLEDGEMENT', second.id, AT)).toBe(false);
      expect(await log.uncertainOther(ticketId, 'ESCALATION_NOTICE', second.id, new Date(AT.getTime() + 1))).toBe(false);
      await log.settle(first.id, { status: 'SENT', at: AT });
      expect(await log.uncertainOther(ticketId, 'ESCALATION_NOTICE', second.id, AT)).toBe(false);
    });

    it('counts the notice of a rule that runs on «escalation created» as an escalation notice of its ticket (ADR-0085 §9, ADR-0053 §4.4)', async () => {
      const log = await make();
      const ticketId = anId();
      const plain = await log.open({ id: anId(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: AT, windowKey: anId(), ruleId: anId() });
      expect(plain.onEscalation).toBe(false);
      await log.handOver(plain.id);
      await log.settle(plain.id, { status: 'SENT', at: AT });
      const exceptId = anId();
      expect(await log.lastSentAt(ticketId, 'ESCALATION_NOTICE')).toBeUndefined();

      const escalated = await log.open({ id: anId(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: AT, windowKey: anId(), ruleId: anId(), onEscalation: true });
      expect(escalated.onEscalation).toBe(true);
      expect((await log.open({ id: anId(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: AT, windowKey: escalated.windowKey, onEscalation: false })).onEscalation).toBe(true); // kept from the first open
      await log.handOver(escalated.id);
      expect(await log.uncertainOther(ticketId, 'ESCALATION_NOTICE', exceptId, AT)).toBe(true);
      const later = new Date(AT.getTime() + 60_000);
      await log.settle(escalated.id, { status: 'SENT', at: later });
      expect(await log.lastSentAt(ticketId, 'ESCALATION_NOTICE')).toEqual(later);
      expect(await log.lastSentAt(ticketId, 'AUTOMATION_NOTICE')).toEqual(later);
      expect((await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT })).onEscalation).toBe(false);
    });

    it('lists the records of a ticket of a kind opened since an instant, of one rule when it names one (ADR-0085 §9)', async () => {
      const log = await make();
      const ticketId = anId();
      const [rule, otherRule] = [anId(), anId()];
      const later = new Date(AT.getTime() + 60_000);
      const acknowledged = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT });
      await log.settle(acknowledged.id, { status: 'SENT', at: AT });
      const ofRule = await log.open({ id: anId(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: later, windowKey: anId(), ruleId: rule });
      await log.open({ id: anId(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: later, windowKey: anId(), ruleId: otherRule });
      await log.open({ id: anId(), ticketId: anId(), kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT });

      expect(await log.recordsOf(ticketId, 'ACKNOWLEDGEMENT', AT)).toEqual([expect.objectContaining({ id: acknowledged.id, status: 'SENT', createdAt: AT })]);
      expect(await log.recordsOf(ticketId, 'ACKNOWLEDGEMENT', later)).toEqual([]);
      expect(await log.recordsOf(ticketId, 'AUTOMATION_NOTICE', AT, rule.toUpperCase())).toEqual([expect.objectContaining({ id: ofRule.id, ruleId: rule, status: 'PENDING' })]);
      expect(await log.recordsOf(ticketId, 'AUTOMATION_NOTICE', AT)).toHaveLength(2);
      expect(await log.recordsOf(ticketId, 'AUTOMATION_NOTICE', AT, 'not-an-id')).toEqual([]);
      expect(await log.recordsOf('not-an-id', 'ACKNOWLEDGEMENT', AT)).toEqual([]);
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

    it('remembers since when a notice waits for its channel: the first wait, never a later one, and only while pending', async () => {
      const log = await make();
      const ticketId = anId();
      const record = await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT });
      expect(record.waitingSince).toBeNull();
      expect(await log.waitForChannel(record.id, AT)).toEqual(AT);
      expect(await log.waitForChannel(record.id, new Date(AT.getTime() + 60_000))).toEqual(AT);
      expect((await log.open({ id: anId(), ticketId, kind: 'ACKNOWLEDGEMENT', productId: PRODUCT, at: AT })).waitingSince).toEqual(AT);
      expect(await log.settle(record.id, { status: 'FAILED', reason: 'CHANNEL_UNAVAILABLE', at: AT })).toBe(true);
      expect(await log.waitForChannel(record.id, AT)).toBeUndefined();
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

/**
 * ADR-0050 §4.5: at most `limit` notices per recipient, product and kind in the window, counted in one atomic step and shared by the replicas. A notice RESERVES
 * its place (idempotent by its id: a retried run takes no second place) and RELEASES it when it never left, so a failure consumes nothing. Run against the
 * in-memory quota and the Mongo one.
 */
export function systemNoticeQuotaContract(make: (options: { readonly limit: number; readonly windowMs: number }) => Promise<SystemNoticeQuota>): void {
  describe('SystemNoticeQuota contract', () => {
    const DAY = 24 * 3_600_000;
    const at = (minutes: number): Date => new Date(AT.getTime() + minutes * 60_000);
    const place = (recipient: string, noticeId = anId(), overrides: { productId?: string; kind?: 'ACKNOWLEDGEMENT' | 'NOT_SUPPORT' } = {}) => ({ productId: PRODUCT, kind: 'ACKNOWLEDGEMENT' as const, recipient, noticeId, ...overrides });

    it('reserves up to the limit within the window, then refuses until the oldest leaves it', async () => {
      const quota = await make({ limit: 3, windowMs: DAY });
      const ask = (minutes: number) => quota.reserve({ ...place('jane@example.org'), at: at(minutes) });
      expect([await ask(0), await ask(10), await ask(20), await ask(30)]).toEqual(['RESERVED', 'RESERVED', 'RESERVED', 'LIMITED']);
      expect(await ask(24 * 60 - 1)).toBe('LIMITED');
      expect(await ask(24 * 60 + 1)).toBe('RESERVED'); // the first left the window
      expect(await ask(24 * 60 + 2)).toBe('LIMITED');
    });

    it('counts each product, kind and address apart, the address in any letter case as one', async () => {
      const quota = await make({ limit: 1, windowMs: DAY });
      expect(await quota.reserve({ ...place('jane@example.org'), at: AT })).toBe('RESERVED');
      expect(await quota.reserve({ ...place('Jane@Example.org'), at: AT })).toBe('LIMITED');
      expect(await quota.reserve({ ...place('jane@example.org', anId(), { productId: OTHER_PRODUCT }), at: AT })).toBe('RESERVED');
      expect(await quota.reserve({ ...place('jane@example.org', anId(), { kind: 'NOT_SUPPORT' }), at: AT })).toBe('RESERVED');
      expect(await quota.reserve({ ...place('bo@example.org'), at: AT })).toBe('RESERVED');
    });

    it('takes one place per notice, however many times its runs reserve it, even at once', async () => {
      const quota = await make({ limit: 2, windowMs: DAY });
      const same = place('retry@example.org');
      expect(await Promise.all(Array.from({ length: 5 }, () => quota.reserve({ ...same, at: AT })))).toEqual(Array(5).fill('RESERVED'));
      expect(await quota.reserve({ ...place('retry@example.org'), at: AT })).toBe('RESERVED');
      expect(await quota.reserve({ ...place('retry@example.org'), at: AT })).toBe('LIMITED');
      expect(await quota.reserve({ ...same, at: at(5) })).toBe('RESERVED'); // still its own place
    });

    it('gives the place of a notice that never left back, and nothing for one it does not hold', async () => {
      const quota = await make({ limit: 1, windowMs: DAY });
      const failed = place('back@example.org');
      expect(await quota.reserve({ ...failed, at: AT })).toBe('RESERVED');
      await quota.release(place('back@example.org'));
      expect(await quota.reserve({ ...place('back@example.org'), at: AT })).toBe('LIMITED');
      await quota.release(failed);
      expect(await quota.reserve({ ...place('back@example.org'), at: AT })).toBe('RESERVED');
    });

    it('reserves exactly the limit when several replicas ask for different notices at once', async () => {
      const quota = await make({ limit: 3, windowMs: DAY });
      const answers = await Promise.all(Array.from({ length: 8 }, () => quota.reserve({ ...place('race@example.org'), at: AT })));
      expect(answers.filter((answer) => answer === 'RESERVED')).toHaveLength(3);
    });

    it.each([[{ limit: 0, windowMs: DAY }], [{ limit: 1.5, windowMs: DAY }], [{ limit: 3, windowMs: 0 }]])('refuses a limit that cannot count: %j', async (options) => {
      await expect(make(options)).rejects.toThrow(RangeError);
    });
  });
}
