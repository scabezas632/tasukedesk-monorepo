import { describe, expect, it } from 'vitest';
import { isFor, sameAudience } from '../audience.js';
import type { Audience } from '../audience.js';

const [BUILDER, AGILE] = ['019a0000-0000-7000-8000-0000000000e1', '019a0000-0000-7000-8000-0000000000e2'];
const only = (...companyIds: string[]): Audience => ({ kind: 'SOME', companyIds });

describe('who a bulletin is for (ADR-0173 §2)', () => {
  it.each([
    ['every company, for a customer of one', { kind: 'ALL' }, BUILDER, true],
    ['every company, for a customer without one', { kind: 'ALL' }, null, true],
    ['some, for a customer of one of them', only(AGILE, BUILDER), BUILDER, true],
    ['some, for a customer of another', only(AGILE), BUILDER, false],
    ['some, for a customer without a company', only(AGILE), null, false],
    ['some that nobody chose yet', only(), BUILDER, false],
  ] as ReadonlyArray<[string, Audience, string | null, boolean]>)('%s', (_, audience, companyId, seen) => {
    expect(isFor(audience, companyId)).toBe(seen);
  });

  it('is the same whatever the order of the companies', () => {
    expect([sameAudience(only(BUILDER, AGILE), only(AGILE, BUILDER)), sameAudience(only(BUILDER), only(AGILE)), sameAudience(only(BUILDER), only(BUILDER, AGILE))]).toEqual([true, false, false]);
    expect([sameAudience({ kind: 'ALL' }, { kind: 'ALL' }), sameAudience({ kind: 'ALL' }, only()), sameAudience(only(), { kind: 'ALL' })]).toEqual([true, false, false]);
  });
});
