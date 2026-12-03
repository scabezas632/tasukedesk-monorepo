import { describe, expect, it } from 'vitest';
import type { PolicySla, ProductPolicySlaReader } from '../../../products/application/ports/product-sla.reader.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { ProductSlaTermsDirectory } from '../product-sla-terms.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const COMPANY = '00000000-0000-7000-8000-00000000c0a1';
const calendar = BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '18:00' }] } }).unwrap();
const customer = (minutes: number) => ({ firstResponseMinutes: minutes, resolutionMinutes: minutes * 4 });
const level = { URGENT: { takeMinutes: 1, resolveMinutes: 2 }, HIGH: { takeMinutes: 1, resolveMinutes: 2 }, NORMAL: { takeMinutes: 1, resolveMinutes: 2 }, LOW: { takeMinutes: 1, resolveMinutes: 2 } };
const slaOf = (policyId: string, minutes: number): PolicySla => ({
  productId: PRODUCT,
  policyId,
  policyName: 'Premium',
  enabled: true,
  enabledAt: new Date('2026-01-01T00:00:00.000Z'),
  pauseOnHold: true,
  measureFirstResponse: true,
  unmeasuredTakeTeamIds: [],
  calendar,
  calendarHistory: [],
  customerTargets: { URGENT: customer(minutes), HIGH: customer(minutes), NORMAL: customer(minutes), LOW: customer(minutes) },
  defaultLevelTargets: level,
  levelTargets: [],
});

/** A products reader that answers the premium policy for `COMPANY` and the default one otherwise, and records what it was asked. */
function reader(known: boolean): ProductPolicySlaReader & { asked: Array<string | null> } {
  const asked: Array<string | null> = [];
  return {
    asked,
    slaFor: (_productId: string, companyId: string | null): Promise<Option<PolicySla>> => {
      asked.push(companyId);
      if (!known) return Promise.resolve(None);
      return Promise.resolve(Some(companyId === COMPANY ? slaOf('00000000-0000-7000-8000-00000000f0a1', 60) : slaOf(PRODUCT, 480)));
    },
    policyNamesOf: () => Promise.resolve(new Map(known ? [[PRODUCT, 'Estándar']] : [])),
  };
}

describe('ProductSlaTermsDirectory (ADR-0058, ADR-0060)', () => {
  it('reads the SLA of the policy of the company, in the terms of the ticket clocks, with the id of the policy', async () => {
    const products = reader(true);
    const terms = (await new ProductSlaTermsDirectory(products).termsOf(PRODUCT, COMPANY)).unwrap();
    expect(terms).toMatchObject({ policyId: '00000000-0000-7000-8000-00000000f0a1', enabled: true, pauseOnHold: true, calendar, targets: { NORMAL: { firstResponseMinutes: 60, resolutionMinutes: 240 } } });
    expect((await new ProductSlaTermsDirectory(products).termsOf(PRODUCT, null)).unwrap()).toMatchObject({ policyId: PRODUCT, targets: { NORMAL: { firstResponseMinutes: 480 } } });
    expect(products.asked).toEqual([COMPANY, null]);
  });

  it('names the live policies of the product (ADR-0060 §8.6)', async () => {
    expect(await new ProductSlaTermsDirectory(reader(true)).policyNamesOf(PRODUCT)).toEqual(new Map([[PRODUCT, 'Estándar']]));
  });

  it('answers None for a product that does not exist', async () => {
    expect((await new ProductSlaTermsDirectory(reader(false)).termsOf(PRODUCT, null)).isNone()).toBe(true);
  });
});
