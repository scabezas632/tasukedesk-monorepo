import { beforeEach, describe, expect, it } from 'vitest';
import { ERASING_CONTEXTS } from '../../domain/erasure-run.js';
import type { ErasingContext } from '../../domain/erasure-run.js';
import { ReapplyErasures } from '../erasure-reapplying.js';
import type { RegisteredErasure } from '../ports/erasure-register.js';
import { PersonalDataHolders } from '../ports/personal-data-holder.js';
import type { ErasureTarget } from '../ports/personal-data-holder.js';

const AT = new Date('2027-03-11T15:00:00.000Z');
const HERS = new Set(['ana@acme.test', 'ana@home.test']);
const erasure = (requestId: string): RegisteredErasure => ({ requestId, at: AT, contactIds: ['c1'], erased: ['t1'], inCopy: ['t2'], kept: ['t3'], texts: ['m1'], isTheirs: (address) => HERS.has(address) });

/** ADR-0191 §8: a backup brought back the people who were erased. */
describe('ReapplyErasures', () => {
  let told: Array<{ readonly context: ErasingContext; readonly target: ErasureTarget }>;
  let left: Partial<Record<ErasingContext, number>>;
  let broken: ErasingContext | undefined;
  let done: string[];
  let reapply: ReapplyErasures;

  beforeEach(() => {
    [told, left, broken, done] = [[], {}, undefined, []];
    const holders = new PersonalDataHolders();
    for (const context of ERASING_CONTEXTS) {
      holders.register({
        context,
        erase: (target) => (broken === context ? Promise.reject(new TypeError('of ana@acme.test')) : Promise.resolve(void told.push({ context, target }))),
        remaining: () => Promise.resolve(left[context] ?? 0),
      });
    }
    reapply = new ReapplyErasures({
      holders,
      register: { all: () => Promise.resolve([erasure('r1'), erasure('r2')]), reapplied: (requestId) => Promise.resolve(void done.push(requestId)) },
      people: { byIds: () => Promise.resolve([{ contactId: 'c1', displayName: 'Ana', email: 'ana@acme.test', companyName: null }]) },
      personTickets: { addressesIn: (ids) => Promise.resolve(ids.includes('t2') && ids.includes('t1') ? ['eva@acme.test', 'ana@home.test', 'ana@acme.test'] : []) },
    });
  });

  it('erases each one again in every context, with the addresses it recognises among the ones that came back', async () => {
    expect(await reapply.execute()).toEqual([{ requestId: 'r1', left: [] }, { requestId: 'r2', left: [] }]);
    expect(told.map(({ context }) => context)).toEqual([...ERASING_CONTEXTS, ...ERASING_CONTEXTS]);
    expect(told[0]!.target).toEqual({ contactIds: ['c1'], addresses: ['ana@acme.test', 'ana@home.test'], erased: ['t1'], inCopy: ['t2'], kept: ['t3'], texts: ['m1'], at: AT, restored: true });
    expect(done).toEqual(['r1', 'r2']);
  });

  it('says where something is left, or what failed by its name only, and does not take it as done', async () => {
    left = { ticketing: 2 };
    broken = 'contacts';
    const expected = [{ context: 'ticketing', remaining: 2 }, { context: 'contacts', failure: 'TypeError' }];
    const [first] = await reapply.execute();
    expect([...first!.left].sort((a, b) => b.context.localeCompare(a.context))).toEqual(expected);
    expect(done).toEqual([]);
  });
});
