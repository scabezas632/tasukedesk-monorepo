import { describe, expect, it } from 'vitest';
import type { TimeInStatusMetrics } from '@tasuke/sdk';
import { categoryRows, isPeriodTooLarge } from '../time-in-status-report';

const OPEN_A = '00000000-0000-7000-8000-0000000000a1';
const OPEN_B = '00000000-0000-7000-8000-0000000000a2';
const GONE = '00000000-0000-7000-8000-0000000000a9';
const figures = (seconds: number, tickets = 1) => ({ ticketCount: tickets, totalSeconds: seconds, averageSeconds: Math.floor(seconds / tickets), totalBusinessSeconds: seconds / 2, averageBusinessSeconds: seconds / 2 / tickets });
const metrics = (categories: TimeInStatusMetrics['categories']): TimeInStatusMetrics => ({ from: '2026-10-01T03:00:00.000Z', to: '2026-11-01T03:00:00.000Z', categories });
const names = new Map([[OPEN_A, 'En análisis'], [OPEN_B, 'Con desarrollo']]);

describe('the rows of the time in status report', () => {
  it('lists the categories in their fixed order, leaving out the ones with no time', () => {
    const rows = categoryRows(
      metrics([
        { category: 'SOLVED', ...figures(60), statuses: [] },
        { category: 'OPEN', ...figures(7200, 2), statuses: [] },
        { category: 'NEW', ...figures(30), statuses: [] },
      ]),
      (id) => names.get(id ?? ''),
    );
    expect(rows.map((row) => row.category)).toEqual(['NEW', 'OPEN', 'SOLVED']);
  });

  it('names each status from the catalog, longest time first, and marks one the catalog no longer knows as unnamed', () => {
    const [open] = categoryRows(
      metrics([{ category: 'OPEN', ...figures(9000, 3), statuses: [{ statusId: OPEN_A, ...figures(1000) }, { statusId: GONE, ...figures(2000) }, { statusId: OPEN_B, ...figures(6000) }] }]),
      (id) => names.get(id ?? ''),
    );
    expect(open?.statuses.map((status) => [status.statusId, status.name])).toEqual([[OPEN_B, 'Con desarrollo'], [GONE, null], [OPEN_A, 'En análisis']]);
    expect(open?.totalSeconds).toBe(9000);
    expect(open?.averageSeconds).toBe(3000);
  });
});

describe('a refusal of a period that holds too many tickets', () => {
  const problem = (code: string) => ({ data: { data: { code, errors: [{ pointer: '#/from', code: 'custom' }] } } });
  it('is the API saying the period is too large, never another refusal', () => {
    expect(isPeriodTooLarge(problem('TIME_IN_STATUS_PERIOD_TOO_LARGE'))).toBe(true);
    expect(isPeriodTooLarge(problem('VALIDATION_FAILED'))).toBe(false);
    expect(isPeriodTooLarge(new Error('boom'))).toBe(false);
  });
});
