import { describe, expect, it } from 'vitest';
import { supportIndicatorsQuerySchema, supportIndicatorsSchema } from '../support-indicators.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const requests = { openedCount: 1, resolvedCount: 1, resolvedWithinTargetCount: 0, pendingCount: 2, waitingSeconds: 60 };
const indicators = {
  productId: PRODUCT,
  date: '2026-12-21',
  timeZone: 'America/Santiago',
  from: '2026-12-21T03:00:00.000Z',
  to: '2026-12-22T03:00:00.000Z',
  targetHours: 24,
  olderThanDays: 7,
  createdCount: 3,
  backlog: { openCount: 2, olderCount: 1 },
  satisfaction: { sentCount: 2, respondedCount: 1, positiveCount: 1 },
  helpDesk: { resolvedCount: 2, resolvedWithinTargetCount: 1 },
  escalations: { resolvedCount: 1, resolvedWithinTargetCount: 1 },
  internalRequests: { ...requests, byProduct: [{ productId: PRODUCT, name: null, ...requests }] },
};

describe('the support indicators contract (ADR-0164)', () => {
  it.each(['2000-01-01', '2024-02-29', '2026-12-21'])('takes the day %s', (date) => {
    expect(supportIndicatorsQuerySchema.parse({ date })).toEqual({ date, targetHours: 24, olderThanDays: 7 });
  });

  it.each(['1999-12-31', '0001-01-01', '2026-02-29', '2026-12-21T00:00:00.000Z', '21-12-2026', '', undefined])('refuses %s', (date) => {
    expect(supportIndicatorsQuerySchema.safeParse({ date }).success).toBe(false);
  });

  it('takes the target in hours and the age of the backlog in days, as the text of a query', () => {
    expect(supportIndicatorsQuerySchema.parse({ date: '2026-12-21', targetHours: '48', olderThanDays: '30' })).toEqual({ date: '2026-12-21', targetHours: 48, olderThanDays: 30 });
    expect(supportIndicatorsQuerySchema.parse({ date: '2026-12-21', targetHours: '1', olderThanDays: '1' })).toMatchObject({ targetHours: 1, olderThanDays: 1 });
    expect(supportIndicatorsQuerySchema.parse({ date: '2026-12-21', targetHours: '8760', olderThanDays: '3650' })).toMatchObject({ targetHours: 8760, olderThanDays: 3650 });
  });

  it.each([{ targetHours: '0' }, { targetHours: '-1' }, { targetHours: '1.5' }, { targetHours: '8761' }, { targetHours: 'two' }, { targetHours: '' }, { olderThanDays: '0' }, { olderThanDays: '0.5' }, { olderThanDays: '3651' }, { olderThanDays: '' }])(
    'refuses %o',
    (limit) => {
      expect(supportIndicatorsQuerySchema.safeParse({ date: '2026-12-21', ...limit }).success).toBe(false);
    },
  );

  it('answers whole counts, and a destination product that no longer exists without a name', () => {
    expect(supportIndicatorsSchema.parse(indicators)).toEqual(indicators);
    expect(supportIndicatorsSchema.safeParse({ ...indicators, createdCount: 1.5 }).success).toBe(false);
    expect(supportIndicatorsSchema.safeParse({ ...indicators, createdCount: -1 }).success).toBe(false);
  });
});
