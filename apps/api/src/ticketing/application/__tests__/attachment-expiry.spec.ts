import { describe, expect, it } from 'vitest';
import type { ExpirableAttachments, ExpirableTotals } from '../../domain/attachment.repository.js';
import type { RetentionStartedTicket } from '../../domain/ticket.repository.js';
import { ExpirableAttachmentsCounter, expiryCutoffOf } from '../attachment-expiry.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');
const ticket = (n: number, at: Date): RetentionStartedTicket => ({ id: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`, retentionStartsAt: at });

/** The tickets whose retention started, a page at a time as the repository walks them (oldest start first, then by id). */
class FakeRetentionStartedTickets {
  readonly asked: Array<{ before: Date; limit: number; after: RetentionStartedTicket | undefined }> = [];
  constructor(private readonly tickets: readonly RetentionStartedTicket[]) {}

  findRetentionStartedBefore(before: Date, limit: number, after?: RetentionStartedTicket): Promise<readonly RetentionStartedTicket[]> {
    this.asked.push({ before, limit, after });
    const start = after === undefined ? 0 : this.tickets.findIndex((t) => t.id === after.id) + 1;
    return Promise.resolve(this.tickets.filter((t) => t.retentionStartsAt < before).slice(start, start + limit));
  }

  findFrozenIds(): Promise<readonly string[]> {
    return Promise.resolve(['frozen']);
  }
}

/** Each ticket holds one file of 100 bytes; an upload query answers a fixed total. */
class FakeExpirableCounts {
  readonly asked: ExpirableAttachments[] = [];
  countExpirable(query: ExpirableAttachments): Promise<ExpirableTotals> {
    this.asked.push(query);
    return Promise.resolve(query.mode === 'TICKET_RESOLVED' ? { count: query.ticketIds.length, bytes: query.ticketIds.length * 100 } : { count: 7, bytes: 700 });
  }
}

/** ADR-0072 §7, §10: one cutoff and one count, so the preview the administrator confirms and the expiry that deletes cannot disagree. */
describe('the attachment expiry cutoff and count', () => {
  it('cuts off the days of the policy before now', () => {
    expect(expiryCutoffOf({ days: 7 }, NOW)).toEqual(new Date('2026-10-13T12:00:00.000Z'));
    expect(expiryCutoffOf({ days: 3650 }, NOW).getTime()).toBe(NOW.getTime() - 3650 * 86_400_000);
  });

  it('counts the files uploaded before the cutoff, whatever their ticket does', async () => {
    const tickets = new FakeRetentionStartedTickets([]);
    const counts = new FakeExpirableCounts();

    expect(await new ExpirableAttachmentsCounter(tickets, counts).count({ days: 30, startsFrom: 'UPLOADED' }, NOW)).toEqual({ count: 7, bytes: 700 });
    expect(counts.asked).toEqual([{ mode: 'UPLOADED', uploadedBefore: expiryCutoffOf({ days: 30 }, NOW), except: ['frozen'] }]);
    expect(tickets.asked).toHaveLength(0);
  });

  it('walks every ticket resolved before the cutoff, a page at a time, and sums the files of each page', async () => {
    const cutoff = expiryCutoffOf({ days: 30 }, NOW);
    const old = new Date(cutoff.getTime() - 1000);
    const tickets = new FakeRetentionStartedTickets([ticket(1, old), ticket(2, old), ticket(3, old), ticket(4, old), ticket(5, old), ticket(6, NOW)]);
    const counts = new FakeExpirableCounts();

    const totals = await new ExpirableAttachmentsCounter(tickets, counts, 2).count({ days: 30, startsFrom: 'TICKET_RESOLVED' }, NOW);

    expect(totals).toEqual({ count: 5, bytes: 500 });
    expect(counts.asked.map((query) => (query.mode === 'TICKET_RESOLVED' ? query.ticketIds.length : -1))).toEqual([2, 2, 1]);
    expect(tickets.asked.map((call) => call.before)).toEqual([cutoff, cutoff, cutoff]);
    expect(tickets.asked.map((call) => call.after?.id)).toEqual([undefined, ticket(2, old).id, ticket(4, old).id]);
  });

  it('counts nothing, and asks no file, when no ticket was resolved before the cutoff', async () => {
    const counts = new FakeExpirableCounts();

    expect(await new ExpirableAttachmentsCounter(new FakeRetentionStartedTickets([]), counts).count({ days: 90, startsFrom: 'TICKET_RESOLVED' }, NOW)).toEqual({ count: 0, bytes: 0 });
    expect(counts.asked).toHaveLength(0);
  });
});
