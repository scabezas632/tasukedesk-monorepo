import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ExamAttemptStore } from '../../../application/ports/exam-attempt.store.js';
import type { ExamAttempt } from '../../../domain/exam-attempt.js';

export interface ExamAttemptWorld {
  readonly attempts: ExamAttemptStore;
  reset(): Promise<void>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, ANA, BETO, CARLA, EXAM, OTHER_EXAM, Q1, Q2, Q3] = [id('aa'), id('ab'), id('e1'), id('e2'), id('e3'), id('a1'), id('a2'), id('c1'), id('c2'), id('c3')];
const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 3, 12, minute));

/** The suite the in-memory and the Mongo store of the attempts at an exam must pass (ADR-0170 §6, §10). */
export function examAttemptStoreContract(make: () => Promise<ExamAttemptWorld>): void {
  let world: ExamAttemptWorld;
  let next = 0;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  const attempt = (contactId: string, turn: number, overrides: Partial<ExamAttempt> = {}): ExamAttempt => ({
    examId: EXAM, contactId, productId: PRODUCT, attempt: turn, number: 1, answeredAt: at(turn), right: 1, total: 3, needed: 3, passed: false, missed: [Q1, Q2], ...overrides,
  });
  const record = (made: ExamAttempt): Promise<boolean> => world.attempts.record({ ...made, id: id((16 + (next++ % 200)).toString(16)) });

  it('knows nothing of who never took it', async () => {
    expect(await world.attempts.lastOf(EXAM, ANA)).toEqual([]);
    expect(await world.attempts.resultsOf(EXAM, [{ id: Q1, since: 1 }])).toEqual({ answered: 0, passed: 0, questions: new Map([[Q1, { asked: 0, missed: 0 }]]) });
  });

  it('keeps each attempt of a person once, and the first that came', async () => {
    expect(await record(attempt(ANA, 1))).toBe(true);
    expect(await record(attempt(ANA, 1, { passed: true, missed: [] }))).toBe(false);
    expect([await record(attempt(ANA, 2)), await record(attempt(BETO, 1)), await record(attempt(ANA, 1, { examId: OTHER_EXAM }))]).toEqual([true, true, true]);
    expect(await world.attempts.lastOf(EXAM, ANA)).toEqual([attempt(ANA, 2), attempt(ANA, 1)]);
  });

  it('tells enough of the last ones to know the turn: all those a day allows', async () => {
    for (let turn = 1; turn <= 12; turn += 1) await record(attempt(ANA, turn));
    expect((await world.attempts.lastOf(EXAM, ANA)).map((made) => made.attempt)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  });

  it('counts people, not attempts: who took it, who passed, and who missed each question as it is asked now', async () => {
    await record(attempt(ANA, 1, { missed: [Q1, Q2] }));
    await record(attempt(ANA, 2, { missed: [Q1] }));
    await record(attempt(ANA, 3, { number: 2, passed: true, missed: [Q3] }));
    await record(attempt(BETO, 1, { missed: [Q2, Q3] }));
    await record(attempt(CARLA, 1, { number: 3, passed: true, missed: [] }));
    await record(attempt(id('e4'), 1, { examId: OTHER_EXAM, passed: true, missed: [Q1] }));
    // Q2 is worded otherwise since the second one, and Q3 since the third.
    expect(await world.attempts.resultsOf(EXAM, [{ id: Q1, since: 1 }, { id: Q2, since: 2 }, { id: Q3, since: 3 }])).toEqual({
      answered: 3,
      passed: 2,
      questions: new Map([[Q1, { asked: 3, missed: 1 }], [Q2, { asked: 2, missed: 0 }], [Q3, { asked: 1, missed: 0 }]]),
    });
    expect((await world.attempts.resultsOf(EXAM, [{ id: Q2, since: 1 }, { id: Q3, since: 1 }])).questions).toEqual(new Map([[Q2, { asked: 3, missed: 2 }], [Q3, { asked: 3, missed: 2 }]]));
    expect(await world.attempts.resultsOf(EXAM, [])).toEqual({ answered: 3, passed: 2, questions: new Map() });
  });

  it('counts and erases those of one person in one product', async () => {
    for (const turn of [1, 2]) await record(attempt(ANA, turn));
    await record(attempt(ANA, 1, { examId: OTHER_EXAM, productId: OTHER_PRODUCT }));
    await record(attempt(BETO, 1));
    expect(await world.attempts.countByProduct(ANA.toUpperCase(), [PRODUCT, OTHER_PRODUCT, id('ac')])).toEqual(new Map([[PRODUCT, 2], [OTHER_PRODUCT, 1]]));
    expect(await world.attempts.countByProduct('nada', [PRODUCT])).toEqual(new Map());
    expect([await world.attempts.erase('nada', PRODUCT), await world.attempts.erase(ANA.toUpperCase(), PRODUCT), await world.attempts.erase(ANA, PRODUCT)]).toEqual([0, 2, 0]);
    expect([await world.attempts.lastOf(EXAM, ANA), await world.attempts.lastOf(EXAM, BETO)]).toEqual([[], [attempt(BETO, 1)]]);
    expect(await world.attempts.countByProduct(ANA, [PRODUCT, OTHER_PRODUCT])).toEqual(new Map([[OTHER_PRODUCT, 1]]));
  });

  it('never crosses an organization', async () => {
    await record(attempt(ANA, 1));
    await inTenant(OTHER_TENANT_ID, async () => {
      expect([await world.attempts.lastOf(EXAM, ANA), await world.attempts.erase(ANA, PRODUCT)]).toEqual([[], 0]);
      expect([(await world.attempts.resultsOf(EXAM, [])).answered, await world.attempts.countByProduct(ANA, [PRODUCT])]).toEqual([0, new Map()]);
    });
    expect(await world.attempts.lastOf(EXAM, ANA)).toHaveLength(1);
  });
}
