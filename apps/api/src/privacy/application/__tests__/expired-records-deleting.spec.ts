import { describe, expect, it } from 'vitest';
import { cutsOf } from '../../domain/data-retention.js';
import { DeleteExpiredRecords } from '../expired-records-deleting.js';

const NOW = new Date('2027-06-30T12:00:00.000Z');
const CUTS = cutsOf({ ticketMonths: 12, auditMonths: 24, products: [] }, NOW);

/** ADR-0191 §6: what was delivered 90 days ago, and the audit trail. */
describe('the events and the audit trail whose period is over', () => {
  const asked: Array<[string, number]> = [];
  const records = (gone: number) => ({ deleteBefore: (before: Date, limit: number) => Promise.resolve((asked.push([before.toISOString(), limit]), gone)) });
  const run = (kind: 'EVENTS' | 'AUDIT', gone: number) => new DeleteExpiredRecords(kind, records(gone), 10).run({ cuts: CUTS, at: NOW, begun: [] });

  it('go a batch in each run, each by its own period, until there are no more', async () => {
    expect(await run('EVENTS', 10)).toEqual({ deleted: 10, more: true });
    expect(await run('AUDIT', 9)).toEqual({ deleted: 9, more: false });
    expect(asked).toEqual([['2027-04-01T12:00:00.000Z', 10], ['2025-06-30T12:00:00.000Z', 10]]);
  });
});
