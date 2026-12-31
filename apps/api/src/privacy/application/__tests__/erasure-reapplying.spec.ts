import { beforeEach, describe, expect, it } from 'vitest';
import { ERASING_CONTEXTS } from '../../domain/erasure-run.js';
import type { ErasingContext } from '../../domain/erasure-run.js';
import { ReapplyErasures } from '../erasure-reapplying.js';
import type { RegisteredErasure } from '../ports/erasure-register.js';
import { PersonalDataHolders } from '../ports/personal-data-holder.js';
import type { ErasureTarget } from '../ports/personal-data-holder.js';

const AT = new Date('2027-03-11T15:00:00.000Z');
const HERS = new Set(['ana@acme.test', 'ana@home.test']);
const erasure = (requestId: string): RegisteredErasure => ({ requestId, at: AT, contactIds: ['c1'], erased: ['t1'], inCopy: ['t2'], kept: ['t3'], texts: ['m1'], here: false, isTheirs: (address) => HERS.has(address) });

/** ADR-0191 §8: a backup brought back the people who were erased. */
describe('ReapplyErasures', () => {
  let told: Array<{ readonly context: ErasingContext; readonly target: ErasureTarget }>;
  let left: Partial<Record<ErasingContext, number>>;
  let broken: ErasingContext | undefined;
  let done: string[];
  let registered: RegisteredErasure[];
  /** The request of an erasure, as this database has it: whether it finished. */
  let runs: Map<string, 'FINISHED' | 'STOPPED'>;
  let reapply: ReapplyErasures;

  beforeEach(() => {
    [told, left, broken, done] = [[], {}, undefined, []];
    [registered, runs] = [[erasure('r1'), erasure('r2')], new Map()];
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
      register: { all: () => Promise.resolve(registered), reapplied: (requestId) => (requestId === 'unwritten' ? Promise.reject(new SyntaxError('no')) : Promise.resolve(void done.push(requestId))) },
      unfinished: { has: (requestId) => Promise.resolve(runs.get(requestId) === 'STOPPED') },
      people: { byIds: (ids) => ids.includes('broken') ? Promise.reject(new RangeError('no')) : Promise.resolve([{ contactId: 'c1', displayName: 'Ana', email: 'ana@acme.test', companyName: null }]) },
      personTickets: { addressesIn: (ids) => Promise.resolve(ids.includes('t2') && ids.includes('t1') ? ['eva@acme.test', 'ana@home.test', 'ana@acme.test'] : []) },
    });
  });

  it('erases each one again in every context, with the addresses it recognises among the ones that came back', async () => {
    expect(await reapply.execute()).toEqual([{ requestId: 'r1', left: [] }, { requestId: 'r2', left: [] }]);
    expect(told.map(({ context }) => context).sort()).toEqual([...ERASING_CONTEXTS, ...ERASING_CONTEXTS].sort());
    expect(told[0]!.target).toEqual({ contactIds: ['c1'], addresses: ['ana@acme.test', 'ana@home.test'], erased: ['t1'], inCopy: ['t2'], kept: ['t3'], texts: ['m1'], at: AT, restored: true });
    expect(done).toEqual(['r1', 'r2']);
  });

  it('says where something is left, or what failed by its name only, and does not take it as done', async () => {
    left = { ticketing: 2 };
    expect((await reapply.execute())[0]).toEqual({ requestId: 'r1', left: [{ context: 'ticketing', remaining: 2 }] });
    left = {};
    broken = 'contacts';
    expect((await reapply.execute())[0]!.left[0]).toEqual({ context: 'contacts', failure: 'TypeError' });
    expect(done).toEqual([]);
  });

  it('leaves for the end what says which addresses are theirs, the tickets last, and does not touch it while something else is left', async () => {
    registered = [erasure('r1')];
    await reapply.execute();
    expect(told.map(({ context }) => context).slice(-2)).toEqual(['contacts', 'ticketing']);

    [told, left] = [[], { satisfaction: 1 }];
    expect((await reapply.execute())[0]!.left).toEqual([{ context: 'satisfaction', remaining: 1 }, { context: 'contacts', waiting: true }, { context: 'ticketing', waiting: true }]);
    expect(told.map(({ context }) => context)).not.toContain('contacts');
    expect(told.map(({ context }) => context)).not.toContain('ticketing');
  });

  it('leaves alone an erasure of this database that did not finish: the panel says so, and its tickets may be in use', async () => {
    registered = [{ ...erasure('r1'), here: true }, { ...erasure('r2'), here: true }];
    runs = new Map([['r1', 'STOPPED'], ['r2', 'FINISHED']]);
    expect(await reapply.execute()).toEqual([{ requestId: 'r2', left: [] }]);
    expect(new Set(told.map(({ target }) => target.restored))).toEqual(new Set([true]));
  });

  it('erases one that this database does not know, whatever its request says', async () => {
    registered = [erasure('r1')];
    runs = new Map([['r1', 'STOPPED']]);
    expect(await reapply.execute()).toEqual([{ requestId: 'r1', left: [] }]);
  });

  it('goes on with the others when it cannot find out who one of them was, or write down that it is done', async () => {
    registered = [{ ...erasure('r1'), contactIds: ['broken'] }, erasure('unwritten'), erasure('r3')];
    expect(await reapply.execute()).toEqual([
      { requestId: 'r1', left: [{ context: null, failure: 'RangeError' }] },
      { requestId: 'unwritten', left: [{ context: null, failure: 'SyntaxError' }] },
      { requestId: 'r3', left: [] },
    ]);
    expect(done).toEqual(['r3']);
  });
});
