import { describe, expect, it } from 'vitest';
import type { PolicySla, ProductPolicySlaReader } from '../../../../products/application/ports/product-sla.reader.js';
import { BusinessCalendar } from '../../../../shared/kernel/business-calendar.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import mongoose, { mongo } from 'mongoose';
import { SlaReadUnavailableError } from '../../../application/ports/sla-read-unavailable.error.js';
import { ProductLevelSlaTermsDirectory } from '../product-level-sla-terms.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const calendar = BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '18:00' }] } }).unwrap();
const targets = (take: number) => ({ URGENT: { takeMinutes: take, resolveMinutes: 100 }, HIGH: { takeMinutes: take + 1, resolveMinutes: 101 }, NORMAL: { takeMinutes: take + 2, resolveMinutes: 102 }, LOW: { takeMinutes: take + 3, resolveMinutes: 103 } });
const COMPANY = '00000000-0000-7000-8000-00000000c0a1';
const SLA: PolicySla = {
  productId: PRODUCT,
  policyId: '00000000-0000-7000-8000-00000000f0a1',
  policyName: 'Premium',
  enabled: true,
  enabledAt: new Date('2026-01-01T00:00:00.000Z'),
  pauseOnHold: false,
  measureFirstResponse: true,
  unmeasuredTakeTeamIds: [],
  calendar,
  calendarHistory: [{ calendar, until: new Date('2026-02-01T00:00:00.000Z') }],
  customerTargets: { URGENT: { firstResponseMinutes: 1, resolutionMinutes: 2 }, HIGH: { firstResponseMinutes: 1, resolutionMinutes: 2 }, NORMAL: { firstResponseMinutes: 1, resolutionMinutes: 2 }, LOW: { firstResponseMinutes: 1, resolutionMinutes: 2 } },
  defaultLevelTargets: targets(10),
  levelTargets: [{ level: 3, targets: targets(50) }],
};

/** A products reader that answers `sla` and records the company of each question. */
const reader = (sla: PolicySla | undefined, asked: Array<string | null> = []): ProductPolicySlaReader => ({
  slaFor: (_productId: string, companyId: string | null): Promise<Option<PolicySla>> => (asked.push(companyId), Promise.resolve(sla === undefined ? None : Some(sla))),
  policyNamesOf: () => Promise.resolve(new Map(sla === undefined ? [] : [[sla.policyId, sla.policyName]])),
});

describe('ProductLevelSlaTermsDirectory (ADR-0058 §6, ADR-0060)', () => {
  it('reads the SLA of the policy of the company in the terms of the level clocks: the row of a level, else the default; none for the help desk', async () => {
    const asked: Array<string | null> = [];
    const terms = (await new ProductLevelSlaTermsDirectory(reader(SLA, asked)).termsOf(PRODUCT, COMPANY)).unwrap();
    expect(asked).toEqual([COMPANY]);
    expect(terms).toMatchObject({ policyId: SLA.policyId, enabled: true, enabledAt: SLA.enabledAt, calendar, calendarHistory: SLA.calendarHistory });
    expect(terms.targetsFor(2, 'HIGH')).toEqual({ takeMinutes: 11, resolveMinutes: 101 });
    expect(terms.targetsFor(3, 'LOW')).toEqual({ takeMinutes: 53, resolveMinutes: 103 });
    expect(terms.targetsFor(1, 'URGENT')).toBeUndefined();
  });

  it('measures the take at every team unless the product turned it off for it (ADR-0136 §1), whatever the spelling of the id', async () => {
    const off = '00000000-0000-7000-8000-0000000000b2';
    const on = '00000000-0000-7000-8000-0000000000b3';
    const none = (await new ProductLevelSlaTermsDirectory(reader(SLA)).termsOf(PRODUCT, null)).unwrap();
    expect([none.measuresTakeAt(off), none.measuresTakeAt(on)]).toEqual([true, true]); // on by default
    const terms = (await new ProductLevelSlaTermsDirectory(reader({ ...SLA, unmeasuredTakeTeamIds: [off] })).termsOf(PRODUCT, null)).unwrap();
    expect([terms.measuresTakeAt(off), terms.measuresTakeAt(off.toUpperCase()), terms.measuresTakeAt(on)]).toEqual([false, false, true]);
  });

  it('names the live policies of the product (ADR-0060 §8.6)', async () => {
    expect(await new ProductLevelSlaTermsDirectory(reader(SLA)).policyNamesOf(PRODUCT)).toEqual(new Map([[SLA.policyId, 'Premium']]));
  });

  it('answers None for a product that does not exist', async () => {
    expect((await new ProductLevelSlaTermsDirectory(reader(undefined)).termsOf(PRODUCT, null)).isNone()).toBe(true);
  });

  describe('a read that fails (R3 review: only an unavailable store degrades the clocks)', () => {
    const failing = (error: Error): ProductPolicySlaReader => ({ slaFor: () => Promise.reject(error), policyNamesOf: () => Promise.reject(error) });

    it.each([
      ['a store that cannot be reached', new mongo.MongoNetworkError('connection reset')],
      ['a store that answers with an error', new mongo.MongoServerError({ message: 'not primary', code: 10107 })],
      ['a failed fetch of a transport', new TypeError('fetch failed')],
      ['a server Mongoose could not select', new mongoose.Error.MongooseServerSelectionError('Server selection timed out after 30000 ms')],
      ['an operation Mongoose buffered until it timed out', new mongoose.Error('Operation `tickets.find()` buffering timed out after 10000ms')],
    ])('translates %s into SlaReadUnavailableError, with the cause kept and never in the message', async (_, error) => {
      const read = new ProductLevelSlaTermsDirectory(failing(error)).termsOf(PRODUCT, null);
      await expect(read).rejects.toBeInstanceOf(SlaReadUnavailableError);
      const thrown = await read.catch((e: unknown) => e);
      expect((thrown as Error).cause).toBe(error);
      expect((thrown as Error).message).not.toContain('connection reset');
    });

    it.each([
      ['a TypeError of a bug', new TypeError('Cannot read properties of undefined')],
      ['a RangeError', new RangeError('Invalid time value')],
      ['a plain Error', new Error('Unexpected state')],
      ['a Mongoose cast error (a bug or storage we did not write)', new mongoose.Error.CastError('UUID', 'x', '_id')],
      ['another Mongoose error', new mongoose.Error('Model is not defined')],
    ])('lets %s surface as it is', async (_, error) => {
      await expect(new ProductLevelSlaTermsDirectory(failing(error)).termsOf(PRODUCT, null)).rejects.toBe(error);
    });
  });
});
