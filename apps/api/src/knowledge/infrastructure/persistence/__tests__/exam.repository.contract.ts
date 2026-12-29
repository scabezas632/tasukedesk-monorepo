import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import type { ExamRepository } from '../../../domain/exam.repository.js';
import { Exam, EXAM_CHANGED } from '../../../domain/exam.js';
import type { ExamKind, WrittenExam, WrittenQuestion } from '../../../domain/exam.js';

export interface ExamWorld {
  readonly exams: ExamRepository;
  reset(): Promise<void>;
  /** The events written with the exams, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, ANA, ARTICLE, COURSE, OTHER_COURSE, Q1, Q2, YES, NO] = [id('aa'), id('ab'), id('e1'), id('a1'), id('b1'), id('b2'), id('c1'), id('c2'), id('d1'), id('d2')];

/** The suite the in-memory and the Mongo store of the exams must pass (ADR-0170 §6). */
export function examRepositoryContract(make: () => Promise<ExamWorld>): void {
  let world: ExamWorld;
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-25T12:00:00.000Z')), ids);
  const ctx = () =>
    contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  const choice: WrittenQuestion = { id: Q1, kind: 'ONE', text: '¿Qué se sube primero?', options: [{ id: YES, text: 'El plano', right: true }, { id: NO, text: 'La foto', right: false }], answer: null, reviewArticleId: ARTICLE };
  const statement: WrittenQuestion = { id: Q2, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId: ARTICLE };
  const content = (overrides: Partial<WrittenExam> = {}): WrittenExam => ({ enabled: true, passMark: 70, attemptsPerDay: 2, shuffled: false, certificate: false, questions: [choice, statement], ...overrides });
  const stored = async (kind: ExamKind, examId: string, overrides: Partial<WrittenExam> = {}, productId = PRODUCT): Promise<Exam> => {
    const exam = Exam.initial({ kind, id: examId, productId });
    expectOk(exam.change(content(overrides), ctx()));
    expectOk(await world.exams.save(exam));
    return exam;
  };
  const load = async (examId: string): Promise<Exam> => (await world.exams.findById(examId)).unwrap();

  it('stores an exam with its event and reads it back, under the id of what it is of', async () => {
    const exam = await stored('COURSE', COURSE);
    expect((await load(COURSE.toUpperCase())).toSnapshot()).toEqual({ ...exam.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: EXAM_CHANGED, payload: { courseId: COURSE, productId: PRODUCT, enabled: true, number: 1 } }]);
  });

  it('stores what its questions say in other languages (ADR-0172 §6)', async () => {
    const translations = [{ language: 'en', text: 'What goes up first?', options: [{ id: YES, text: 'The plan' }] }] as const;
    const exam = await stored('ARTICLE', ARTICLE, { questions: [{ ...choice, translations }, statement] });
    expectOk((await load(ARTICLE)).change(content({ questions: [{ ...choice, translations }, statement] }), ctx()));
    const changed = await load(ARTICLE);
    expectOk(changed.change(content({ questions: [{ ...choice, text: '¿Qué se sube antes?', options: choice.options.map((option) => ({ ...option, text: `${option.text}!` })), translations }, statement] }), ctx()));
    expect(exam.toSnapshot().questions[0]?.translations).toEqual([{ ...translations[0], options: [{ id: YES, text: 'The plan' }, { id: NO, text: '' }], behind: [] }]);
    expectOk(await world.exams.save(changed));
    expect((await load(ARTICLE)).toSnapshot()).toEqual({ ...changed.toSnapshot(), version: 2 });
    expect((await load(ARTICLE)).toSnapshot().questions.map((question) => question.translations.map(({ behind }) => behind))).toEqual([[['', YES]], []]);
  });

  it('stores one half written, of an article', async () => {
    const exam = await stored('ARTICLE', ARTICLE, { enabled: false, questions: [{ ...choice, text: '', options: [] }, { ...statement, answer: null }] });
    expect((await load(ARTICLE)).toSnapshot()).toEqual({ ...exam.toSnapshot(), version: 1 });
  });

  it('tells which articles of these products have one that is on and gives a certificate', async () => {
    const [other, off, without] = [id('a2'), id('a3'), id('a4')];
    await stored('ARTICLE', ARTICLE, { certificate: true });
    await stored('ARTICLE', other, { certificate: true }, OTHER_PRODUCT);
    await stored('ARTICLE', off, { certificate: true, enabled: false });
    await stored('ARTICLE', without);
    await stored('COURSE', COURSE, { certificate: true });
    expect((await load(ARTICLE)).toSnapshot().certificate).toBe(true);
    expect([await world.exams.certifyingArticles([PRODUCT]), await world.exams.certifyingArticles([PRODUCT, OTHER_PRODUCT]), await world.exams.certifyingArticles([])]).toEqual([new Set([ARTICLE]), new Set([ARTICLE, other]), new Set()]);
    expect(await inTenant(OTHER_TENANT_ID, () => world.exams.certifyingArticles([PRODUCT]))).toEqual(new Set());
  });

  it('refuses a stale write and writes nothing of it, the first one included', async () => {
    const late = Exam.initial({ kind: 'COURSE', id: COURSE, productId: PRODUCT });
    expectOk(late.change(content({ passMark: 10 }), ctx()));
    await stored('COURSE', COURSE);
    expectErr(await world.exams.save(late), ConcurrencyError);
    const [first, second] = [await load(COURSE), await load(COURSE)];
    expectOk(first.change(content({ passMark: 50 }), ctx()));
    expectOk(await world.exams.save(first));
    expectOk(second.change(content({ passMark: 60 }), ctx()));
    expectErr(await world.exams.save(second), ConcurrencyError);
    const { passMark, number, version } = (await load(COURSE)).toSnapshot();
    expect([passMark, number, version, (await world.events()).length]).toEqual([50, 2, 2, 2]);
  });

  it('tells which courses of these products ask for one now', async () => {
    await stored('COURSE', COURSE);
    await stored('COURSE', OTHER_COURSE, { enabled: false });
    await stored('COURSE', id('b3'), { passMark: 100, questions: [statement] }, OTHER_PRODUCT);
    await stored('ARTICLE', ARTICLE);
    expect(await world.exams.askedOfCourses([PRODUCT])).toEqual(new Map([[COURSE, { id: COURSE, questionCount: 2, passMark: 70 }]]));
    expect(await world.exams.askedOfCourses([PRODUCT, OTHER_PRODUCT])).toEqual(new Map([[COURSE, { id: COURSE, questionCount: 2, passMark: 70 }], [id('b3'), { id: id('b3'), questionCount: 1, passMark: 100 }]]));
    expect(await world.exams.askedOfCourses([])).toEqual(new Map());
  });

  it('finds nothing for one nobody wrote, a value that is not an id, or that of another organization', async () => {
    await stored('COURSE', COURSE);
    for (const unknown of [ARTICLE, 'nada', '']) expect((await world.exams.findById(unknown)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.exams.findById(COURSE)).isNone()).toBe(true);
      expect(await world.exams.askedOfCourses([PRODUCT])).toEqual(new Map());
    });
  });
}
