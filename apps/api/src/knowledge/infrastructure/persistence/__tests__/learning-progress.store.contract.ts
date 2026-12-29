import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { Completable, CompletedArticle, LearningProgressStore, PassedExam, CourseToFinish } from '../../../application/ports/learning-progress.store.js';
import { NO_PROGRESS } from '../../../domain/learning-progress.js';

export interface LearningProgressWorld {
  readonly progress: LearningProgressStore;
  reset(): Promise<void>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, ANA, BETO, CARLA, ENTER, KEYS, INVITE, COURSE, OTHER_COURSE] = [id('aa'), id('ab'), id('e1'), id('e2'), id('e3'), id('a1'), id('a2'), id('a3'), id('b1'), id('b2')];
const PATH = id('c9');
const day = (date: number): Date => new Date(Date.UTC(2027, 0, date));

/** The suite the in-memory and the Mongo store of what each person completed must pass (ADR-0170 §5, §10). */
export function learningProgressStoreContract(make: () => Promise<LearningProgressWorld>): void {
  let world: LearningProgressWorld;
  let next = 0;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  const complete = (articleId: string, date: number, overrides: Partial<CompletedArticle> = {}): Promise<void> => world.progress.complete({ id: id((16 + (next++ % 200)).toString(16)), contactId: ANA, productId: PRODUCT, articleId, number: 1, at: day(date), ...overrides });
  const finish = (articleIds: readonly string[], date: number, overrides: Partial<CourseToFinish> = {}): Promise<void> => world.progress.finish({ productId: PRODUCT, courseId: COURSE, articleIds, at: day(date), ...overrides });
  const coursesOf = async (contactId: string, productId = PRODUCT): Promise<ReadonlyMap<string, Date>> => (await world.progress.of(contactId, [productId])).courses;
  const article = (articleId: string): Completable => ({ kind: 'ARTICLE', id: articleId, productId: PRODUCT });
  const course = (courseId: string): Completable => ({ kind: 'COURSE', id: courseId, productId: PRODUCT });
  const pass = (examId: string, date: number, contactId = ANA, overrides: Partial<PassedExam> = {}): Promise<void> =>
    world.progress.pass({ id: id((16 + (next++ % 200)).toString(16)), contactId, productId: PRODUCT, examId, number: 1, at: day(date), ...overrides });
  const examsOf = async (contactId: string) => (await world.progress.of(contactId, [PRODUCT])).exams;

  it('knows nothing of who completed nothing', async () => {
    expect(await world.progress.of(ANA, [PRODUCT])).toEqual(NO_PROGRESS);
    expect(await world.progress.of(ANA, [])).toEqual(NO_PROGRESS);
  });

  it('keeps each article once, whatever is said again', async () => {
    await complete(ENTER, 3, { number: 2 });
    await complete(ENTER, 4, { number: 2 });
    await complete(ENTER, 5, { number: 1 });
    await complete(KEYS, 6);
    expect((await world.progress.of(ANA, [PRODUCT])).articles).toEqual(new Map([[ENTER, { number: 2, completedAt: day(3) }], [KEYS, { number: 1, completedAt: day(6) }]]));
  });

  it('puts a newer publication, and its day, in the place of the one they had completed', async () => {
    await complete(ENTER, 3);
    await complete(KEYS, 3);
    await complete(ENTER, 9, { number: 4 });
    expect((await world.progress.of(ANA, [PRODUCT])).articles).toEqual(new Map([[ENTER, { number: 4, completedAt: day(9) }], [KEYS, { number: 1, completedAt: day(3) }]]));
  });

  it('keeps the language they read it in, and lets one take the place of a newer publication only when it is told which (ADR-0172 §5)', async () => {
    await complete(ENTER, 3, { number: 4, language: 'es' });
    await complete(ENTER, 4, { number: 3, language: 'en' });
    const kept = async () => (await world.progress.of(ANA, [PRODUCT])).articles.get(ENTER);
    expect(await kept()).toEqual({ number: 4, completedAt: day(3), language: 'es' });
    await complete(ENTER, 5, { number: 3, language: 'en', insteadOf: 5 }); // another tab completed it meanwhile: it is not the one it knew of
    expect(await kept()).toEqual({ number: 4, completedAt: day(3), language: 'es' });
    await complete(ENTER, 6, { number: 3, language: 'en', insteadOf: 4 });
    expect(await kept()).toEqual({ number: 3, completedAt: day(6), language: 'en' });
    await complete(ENTER, 7, { number: 6 });
    expect(await kept()).toEqual({ number: 6, completedAt: day(7) });
    expect(Object.keys((await kept()) ?? {})).not.toContain('language');
  });

  it('tells what a person completed in several products together, and nobody else’s', async () => {
    await complete(ENTER, 3);
    await complete(KEYS, 4, { productId: OTHER_PRODUCT });
    await complete(INVITE, 5, { contactId: BETO });
    await finish([KEYS], 4, { productId: OTHER_PRODUCT });
    const { articles, courses } = await world.progress.of(ANA, [PRODUCT, OTHER_PRODUCT]);
    expect([new Set(articles.keys()), courses]).toEqual([new Set([ENTER, KEYS]), new Map([[COURSE, day(4)]])]);
    expect([...(await world.progress.of(ANA, [PRODUCT])).articles.keys()]).toEqual([ENTER]);
  });

  it('tells what each of several people did in these products, and names nobody who did nothing there', async () => {
    await complete(ENTER, 3);
    await complete(KEYS, 4, { productId: OTHER_PRODUCT });
    await finish([KEYS], 4, { productId: OTHER_PRODUCT });
    await pass(COURSE, 5, BETO);
    await complete(INVITE, 6, { contactId: CARLA, productId: OTHER_PRODUCT });
    const [both, one] = [await world.progress.ofPeople([ANA, BETO, CARLA, id('e4')], [PRODUCT, OTHER_PRODUCT]), await world.progress.ofPeople([ANA, CARLA], [PRODUCT])];
    expect(new Set(both.keys())).toEqual(new Set([ANA, BETO, CARLA]));
    for (const contactId of [ANA, BETO, CARLA]) expect(both.get(contactId)).toEqual(await world.progress.of(contactId, [PRODUCT, OTHER_PRODUCT]));
    expect(one).toEqual(new Map([[ANA, await world.progress.of(ANA, [PRODUCT])]]));
    expect([await world.progress.ofPeople([], [PRODUCT]), await world.progress.ofPeople([ANA], [])]).toEqual([new Map(), new Map()]);
  });

  it('finishes a course once, for whoever completed all of it', async () => {
    await complete(ENTER, 1);
    await complete(KEYS, 2);
    await complete(ENTER, 2, { contactId: BETO });
    await finish([ENTER, KEYS], 2);
    await finish([ENTER, KEYS], 8);
    expect([await coursesOf(ANA), await coursesOf(BETO), await coursesOf(CARLA)]).toEqual([new Map([[COURSE, day(2)]]), new Map(), new Map()]);
    await finish([ENTER], 9); // an article was taken from it: it ends for who was waiting for that one, and nothing changes for who had finished
    expect([await coursesOf(ANA), await coursesOf(BETO)]).toEqual([new Map([[COURSE, day(2)]]), new Map([[COURSE, day(9)]])]);
  });

  it('finishes it for one person alone, in their product, and for nobody when there is nothing to complete', async () => {
    for (const contactId of [ANA, BETO]) await complete(ENTER, 1, { contactId });
    await complete(ENTER, 1, { productId: OTHER_PRODUCT });
    await finish([], 2);
    await finish([ENTER], 2, { contactId: ANA });
    await finish([ENTER], 3, { courseId: OTHER_COURSE, contactId: ANA });
    expect([await coursesOf(ANA), await coursesOf(BETO), await coursesOf(ANA, OTHER_PRODUCT)]).toEqual([new Map([[COURSE, day(2)], [OTHER_COURSE, day(3)]]), new Map(), new Map()]);
  });

  it('keeps that a person passed an exam, the first time they did, also when it is the first thing they do', async () => {
    await pass(COURSE, 3, ANA, { number: 2 });
    await pass(COURSE, 4, ANA, { number: 3 });
    await complete(ENTER, 5);
    await pass(ENTER, 6);
    await pass(ENTER, 6, BETO, { productId: OTHER_PRODUCT });
    expect(await world.progress.of(ANA, [PRODUCT])).toEqual({ articles: new Map([[ENTER, { number: 1, completedAt: day(5) }]]), courses: new Map(), learningPaths: new Map(), exams: new Map([[COURSE, { number: 2, passedAt: day(3) }], [ENTER, { number: 1, passedAt: day(6) }]]) });
    expect(await examsOf(BETO)).toEqual(new Map());
    expect((await world.progress.of(BETO, [PRODUCT, OTHER_PRODUCT])).exams).toEqual(new Map([[ENTER, { number: 1, passedAt: day(6) }]]));
    await pass(OTHER_COURSE, 7, BETO, { language: 'en' }); // ADR-0172 §5: the one its certificate is titled in
    expect((await examsOf(BETO)).get(OTHER_COURSE)).toEqual({ number: 1, passedAt: day(7), language: 'en' });
  });

  it('finishes a course with an exam for whoever completed all of it and passed it', async () => {
    for (const contactId of [ANA, BETO]) await complete(ENTER, 1, { contactId });
    for (const contactId of [ANA, CARLA]) await pass(COURSE, 2, contactId);
    await pass(OTHER_COURSE, 2, BETO);
    await finish([ENTER], 3, { examId: COURSE });
    expect([await coursesOf(ANA), await coursesOf(BETO), await coursesOf(CARLA)]).toEqual([new Map([[COURSE, day(3)]]), new Map(), new Map()]);
    await finish([ENTER], 4); // its exam was turned off
    expect([await coursesOf(ANA), await coursesOf(BETO), await coursesOf(CARLA)]).toEqual([new Map([[COURSE, day(3)]]), new Map([[COURSE, day(4)]]), new Map()]);
  });

  it('tells who completed an article, finished a course or passed an exam, the last one first, a page at a time', async () => {
    for (const [contactId, date] of [[ANA, 5], [BETO, 7], [CARLA, 5]] as const) await complete(ENTER, date, { contactId });
    await complete(KEYS, 9, { contactId: ANA });
    await complete(ENTER, 9, { productId: OTHER_PRODUCT, contactId: id('e4') });
    await finish([ENTER], 8, { contactId: CARLA });
    const everybody = [{ contactId: BETO, completedAt: day(7) }, { contactId: CARLA, completedAt: day(5) }, { contactId: ANA, completedAt: day(5) }];
    expect(await world.progress.completersOf(article(ENTER.toUpperCase()), { limit: 10 })).toEqual({ total: 3, completers: everybody });
    expect(await world.progress.completersOf(article(ENTER), { limit: 2 })).toEqual({ total: 3, completers: everybody.slice(0, 2) });
    expect(await world.progress.completersOf(article(ENTER), { limit: 2, after: everybody[1] })).toEqual({ total: 3, completers: everybody.slice(2) });
    expect(await world.progress.completersOf(course(COURSE), { limit: 10 })).toEqual({ total: 1, completers: [{ contactId: CARLA, completedAt: day(8) }] });
    for (const [contactId, date] of [[ANA, 2], [BETO, 4]] as const) await pass(ENTER, date, contactId);
    const exam = (examId: string): Completable => ({ kind: 'EXAM', id: examId, productId: PRODUCT });
    expect(await world.progress.completersOf(exam(ENTER), { limit: 10 })).toEqual({ total: 2, completers: [{ contactId: BETO, completedAt: day(4) }, { contactId: ANA, completedAt: day(2) }] });
    expect(await world.progress.completersOf(exam(ENTER), { limit: 1, after: { contactId: BETO, completedAt: day(4) } })).toEqual({ total: 2, completers: [{ contactId: ANA, completedAt: day(2) }] });
    for (const nothing of [article(INVITE), course(OTHER_COURSE), exam(COURSE), article('nada')]) expect(await world.progress.completersOf(nothing, { limit: 10 })).toEqual({ total: 0, completers: [] });
  });

  it('counts who finished each course of the product', async () => {
    for (const contactId of [ANA, BETO]) await complete(ENTER, 1, { contactId });
    await complete(ENTER, 1, { productId: OTHER_PRODUCT });
    await finish([ENTER], 2);
    await finish([ENTER], 2, { courseId: OTHER_COURSE, contactId: BETO });
    await finish([ENTER], 2, { productId: OTHER_PRODUCT, courseId: id('b3') });
    expect(await world.progress.finishersByCourse(PRODUCT)).toEqual(new Map([[COURSE, 2], [OTHER_COURSE, 1]]));
  });

  it('finishes a path once, on the day of the last of its courses, for whoever finished all of them (ADR-0177 §3)', async () => {
    for (const contactId of [ANA, BETO, CARLA]) await complete(ENTER, 1, { contactId });
    await finish([ENTER], 6, { contactId: ANA });
    await finish([ENTER], 2, { courseId: OTHER_COURSE, contactId: ANA });
    await finish([ENTER], 3, { contactId: BETO });
    const finishPath = (courseIds: readonly string[], contactId?: string) => world.progress.finishPath({ productId: PRODUCT, learningPathId: PATH, courseIds, ...(contactId === undefined ? {} : { contactId }) });
    const pathsOf = async (contactId: string) => (await world.progress.of(contactId, [PRODUCT])).learningPaths;
    await finishPath([]);
    await finishPath([COURSE, OTHER_COURSE], BETO);
    expect([await pathsOf(ANA), await pathsOf(BETO)]).toEqual([new Map(), new Map()]);
    await finishPath([COURSE, OTHER_COURSE]);
    expect([await pathsOf(ANA), await pathsOf(BETO), await pathsOf(CARLA)]).toEqual([new Map([[PATH, day(6)]]), new Map(), new Map()]);
    await finishPath([COURSE]); // it lost a course: it ends for who was waiting for that one, on the day of the one left
    await finishPath([OTHER_COURSE]);
    expect([await pathsOf(ANA), await pathsOf(BETO), await pathsOf(CARLA)]).toEqual([new Map([[PATH, day(6)]]), new Map([[PATH, day(3)]]), new Map()]);
    const path: Completable = { kind: 'PATH', id: PATH, productId: PRODUCT };
    expect(await world.progress.completersOf(path, { limit: 10 })).toEqual({ total: 2, completers: [{ contactId: ANA, completedAt: day(6) }, { contactId: BETO, completedAt: day(3) }] });
    expect(await world.progress.finishersByLearningPath(PRODUCT)).toEqual(new Map([[PATH, 2]]));
    await inTenant(OTHER_TENANT_ID, async () => expect(await world.progress.finishersByLearningPath(PRODUCT)).toEqual(new Map()));
    expect(await world.progress.erase(ANA, PRODUCT)).toBe(true); // ADR-0170 §10: the paths they finished go with the rest
    expect(await pathsOf(ANA)).toEqual(new Map());
  });

  it('erases what it keeps of one person in one product, and says whether there was anything', async () => {
    await complete(ENTER, 1);
    await complete(KEYS, 1);
    await finish([ENTER], 1);
    await complete(ENTER, 1, { contactId: BETO });
    await complete(ENTER, 1, { productId: OTHER_PRODUCT });
    expect(await world.progress.countByProduct(ANA.toUpperCase(), [PRODUCT, OTHER_PRODUCT, id('ac')])).toEqual(new Map([[PRODUCT, { completed: 2, passed: 0 }], [OTHER_PRODUCT, { completed: 1, passed: 0 }]]));
    expect(await inTenant(OTHER_TENANT_ID, () => world.progress.erase(ANA, PRODUCT))).toBe(false);
    expect(await world.progress.erase('nada', PRODUCT)).toBe(false);
    expect(await world.progress.erase(ANA.toUpperCase(), PRODUCT)).toBe(true);
    expect(await world.progress.erase(ANA, PRODUCT)).toBe(false);
    expect(await world.progress.of(ANA, [PRODUCT])).toEqual(NO_PROGRESS);
    expect(await world.progress.countByProduct(ANA, [PRODUCT, OTHER_PRODUCT])).toEqual(new Map([[OTHER_PRODUCT, { completed: 1, passed: 0 }]]));
    expect(await world.progress.countByProduct(BETO, [PRODUCT])).toEqual(new Map([[PRODUCT, { completed: 1, passed: 0 }]]));
    await pass(COURSE, 3);
    expect(await world.progress.countByProduct(ANA, [PRODUCT])).toEqual(new Map([[PRODUCT, { completed: 0, passed: 1 }]]));
    expect(await world.progress.countByProduct('nada', [PRODUCT])).toEqual(new Map());
  });

  it('says whether it keeps anything of the person there, and changes none of it', async () => {
    await complete(ENTER, 1);
    const before = await world.progress.of(ANA, [PRODUCT]);
    expect([await world.progress.hold(ANA, PRODUCT), await world.progress.hold(ANA, OTHER_PRODUCT), await world.progress.hold(BETO, PRODUCT)]).toEqual([true, false, false]);
    expect(await inTenant(OTHER_TENANT_ID, () => world.progress.hold(ANA, PRODUCT))).toBe(false);
    expect([await world.progress.of(ANA, [PRODUCT]), await world.progress.of(BETO, [PRODUCT])]).toEqual([before, NO_PROGRESS]);
  });

  it('never crosses an organization', async () => {
    await complete(ENTER, 1);
    await inTenant(OTHER_TENANT_ID, async () => {
      await finish([ENTER], 2);
      expect(await world.progress.of(ANA, [PRODUCT])).toEqual(NO_PROGRESS);
      expect(await world.progress.completersOf(article(ENTER), { limit: 10 })).toEqual({ total: 0, completers: [] });
      expect([await world.progress.finishersByCourse(PRODUCT), await world.progress.countByProduct(ANA, [PRODUCT]), await world.progress.ofPeople([ANA], [PRODUCT])]).toEqual([new Map(), new Map(), new Map()]);
    });
    expect(await coursesOf(ANA)).toEqual(new Map());
  });
}
