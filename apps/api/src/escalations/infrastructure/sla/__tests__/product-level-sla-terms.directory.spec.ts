import { describe, expect, it } from 'vitest';
import type { ProductSla, ProductSlaReader } from '../../../../products/application/ports/product-sla.reader.js';
import { BusinessCalendar } from '../../../../shared/kernel/business-calendar.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import { ProductLevelSlaTermsDirectory } from '../product-level-sla-terms.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const calendar = BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '18:00' }] } }).unwrap();
const targets = (take: number) => ({ URGENT: { takeMinutes: take, resolveMinutes: 100 }, HIGH: { takeMinutes: take + 1, resolveMinutes: 101 }, NORMAL: { takeMinutes: take + 2, resolveMinutes: 102 }, LOW: { takeMinutes: take + 3, resolveMinutes: 103 } });
const SLA: ProductSla = {
  productId: PRODUCT,
  enabled: true,
  enabledAt: new Date('2026-01-01T00:00:00.000Z'),
  pauseOnHold: false,
  calendar,
  calendarHistory: [{ calendar, until: new Date('2026-02-01T00:00:00.000Z') }],
  customerTargets: { URGENT: { firstResponseMinutes: 1, resolutionMinutes: 2 }, HIGH: { firstResponseMinutes: 1, resolutionMinutes: 2 }, NORMAL: { firstResponseMinutes: 1, resolutionMinutes: 2 }, LOW: { firstResponseMinutes: 1, resolutionMinutes: 2 } },
  defaultLevelTargets: targets(10),
  levelTargets: [{ level: 3, targets: targets(50) }],
};

const reader = (sla: ProductSla | undefined): ProductSlaReader => ({ slaOf: (): Promise<Option<ProductSla>> => Promise.resolve(sla === undefined ? None : Some(sla)) });

describe('ProductLevelSlaTermsDirectory (ADR-0058 §6)', () => {
  it('reads the product SLA in the terms of the level clocks: the row of a level, else the default; none for the help desk', async () => {
    const terms = (await new ProductLevelSlaTermsDirectory(reader(SLA)).termsOf(PRODUCT)).unwrap();
    expect(terms).toMatchObject({ enabled: true, enabledAt: SLA.enabledAt, calendar, calendarHistory: SLA.calendarHistory });
    expect(terms.targetsFor(2, 'HIGH')).toEqual({ takeMinutes: 11, resolveMinutes: 101 });
    expect(terms.targetsFor(3, 'LOW')).toEqual({ takeMinutes: 53, resolveMinutes: 103 });
    expect(terms.targetsFor(1, 'URGENT')).toBeUndefined();
  });

  it('answers None for a product that does not exist', async () => {
    expect((await new ProductLevelSlaTermsDirectory(reader(undefined)).termsOf(PRODUCT)).isNone()).toBe(true);
  });
});
