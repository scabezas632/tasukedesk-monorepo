import { knowledgeEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidExamError } from '../exam.errors.js';
import { Exam, EXAM_CHANGED, MAX_ATTEMPTS_PER_DAY, MAX_EXAM_QUESTIONS, MAX_OPTION_TEXT, MAX_QUESTION_OPTIONS, MAX_QUESTION_TEXT } from '../exam.js';
import type { ExamKind, ExamQuestion, WrittenExam, WrittenQuestion } from '../exam.js';
import { isOutdatedQuestion } from '../question-translation.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, ANA, ARTICLE, COURSE, Q1, Q2, Q3, YES, NO, MAYBE] = [id('aa'), id('e1'), id('a1'), id('b1'), id('c1'), id('c2'), id('c3'), id('d1'), id('d2'), id('d3')];

const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] };
const clock = new FakeClock(new Date('2026-12-25T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor, correlationId: 'corr-1' });

const right = (optionId: string, text = 'a') => ({ id: optionId, text, right: true });
const wrong = (optionId: string, text = 'b') => ({ id: optionId, text, right: false });
const one = (overrides: Partial<ExamQuestion> = {}): ExamQuestion => ({ id: Q1, kind: 'ONE', text: '¿Qué se sube primero?', options: [right(YES, 'El plano'), wrong(NO, 'La foto')], answer: null, reviewArticleId: null, translations: [], ...overrides });
const several = (overrides: Partial<ExamQuestion> = {}): ExamQuestion => ({
  id: Q2,
  kind: 'SEVERAL',
  text: '¿Quién puede firmar?',
  options: [right(YES, 'Quien inspecciona'), wrong(NO, 'Una visita'), right(MAYBE, 'Quien dirige la obra')],
  answer: null,
  reviewArticleId: null,
  translations: [],
  ...overrides,
});
const trueOrFalse = (overrides: Partial<ExamQuestion> = {}): ExamQuestion => ({ id: Q3, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId: null, translations: [], ...overrides });

const content = (overrides: Partial<WrittenExam> = {}): WrittenExam => ({ enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [one(), several(), trueOrFalse()], ...overrides });
const initial = (kind: ExamKind = 'ARTICLE'): Exam => Exam.initial({ kind, id: kind === 'ARTICLE' ? ARTICLE : COURSE, productId: PRODUCT });
const written = (overrides: Partial<WrittenExam> = {}): Exam => {
  const exam = initial();
  expectOk(exam.change(content(overrides), ctx()));
  exam.pullEvents();
  return exam;
};
const refusal = (overrides: Partial<WrittenExam>, kind: ExamKind = 'ARTICLE') => {
  const { field, reason, question } = expectErr(initial(kind).change(content(overrides), ctx()), InvalidExamError);
  return question === undefined ? [field, reason] : [field, reason, question];
};

/** ADR-0170 §6: what an article or a course asks before it is completed. A customer is corrected here, never in their browser. */
describe('Exam', () => {
  it('asks nothing until somebody writes it, and starts with the values of the decision', () => {
    expect(initial().toSnapshot()).toEqual({
      kind: 'ARTICLE', id: ARTICLE, productId: PRODUCT, version: 0, number: 1, asked: false, enabled: false, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false, questions: [], updatedAt: null, updatedBy: null,
    });
    expect(initial('COURSE').id).toBe(COURSE); // one each: it has the id of what it is of
  });

  it('records that it changed with ids and facts, never what it asks', () => {
    for (const [kind, subject] of [['ARTICLE', { articleId: ARTICLE }], ['COURSE', { courseId: COURSE }]] as const) {
      const exam = initial(kind);
      expectOk(exam.change(content({ questions: [one({ reviewArticleId: ARTICLE })] }), ctx()));
      const [event, ...rest] = exam.pullEvents();
      expect([event?.type, event?.aggregateType, event?.aggregateId, event?.productId, rest]).toEqual([EXAM_CHANGED, 'Exam', exam.id, PRODUCT, []]);
      expect(event?.payload).toEqual({ ...subject, productId: PRODUCT, enabled: true, number: 1 });
      expect(knowledgeEventSchemas[EXAM_CHANGED].safeParse(event?.payload).success).toBe(true);
    }
    expect(written().toSnapshot()).toMatchObject({ updatedAt: clock.now(), updatedBy: ANA });
  });

  it('changes nothing, and records nothing, when it is saved as it was', () => {
    const exam = written();
    expectOk(exam.change(content({ questions: [one({ text: ' ¿Qué se sube primero? ' }), several(), trueOrFalse()] }), ctx()));
    expect(exam.pullEvents()).toEqual([]);
  });

  it('keeps of each question only what its kind has, and in an article no place to review it: it is that article', () => {
    const { questions } = written({ questions: [one({ answer: true, reviewArticleId: COURSE }), trueOrFalse({ options: [right(YES)] })] }).toSnapshot();
    expect(questions).toEqual([{ ...one(), since: 1 }, { ...trueOrFalse(), since: 1 }]);
  });

  it('gives a certificate only in an article: at the end of a course it is the course that gives it', () => {
    const [ofArticle, forCourse] = [initial(), initial('COURSE')];
    for (const exam of [ofArticle, forCourse]) expectOk(exam.change(content({ certificate: true, questions: [one({ reviewArticleId: ARTICLE })] }), ctx()));
    expect([ofArticle.toSnapshot().certificate, forCourse.toSnapshot().certificate]).toEqual([true, false]);
  });

  it('keeps a question half written while it is off', () => {
    const { questions } = written({ enabled: false, questions: [one({ text: ' ', options: [wrong(YES, '')] }), trueOrFalse({ answer: null })] }).toSnapshot();
    expect(questions).toMatchObject([{ text: '', options: [{ text: '', right: false }] }, { answer: null }]);
    expect(initial('COURSE').change(content({ enabled: false, questions: [one()] }), ctx()).isOk()).toBe(true);
  });

  it.each<[string, Partial<WrittenExam>, unknown[]]>([
    ['no question', { questions: [] }, ['questions', 'REQUIRED']],
    ['a question without words', { questions: [trueOrFalse(), one({ text: '  ' })] }, ['questions', 'REQUIRED', 2]],
    ['one option alone', { questions: [one({ options: [right(YES)] })] }, ['questions', 'OPTIONS', 1]],
    ['an option without words', { questions: [several({ options: [right(YES), wrong(NO, ' ')] })] }, ['questions', 'OPTIONS', 1]],
    ['no right option', { questions: [one({ options: [wrong(YES), wrong(NO)] })] }, ['questions', 'ANSWER', 1]],
    ['no right option among several', { questions: [several({ options: [wrong(YES), wrong(NO)] })] }, ['questions', 'ANSWER', 1]],
    ['true or false without its answer', { questions: [trueOrFalse({ answer: null })] }, ['questions', 'ANSWER', 1]],
  ])('is not turned on with %s, which it may have while it is off', (_, overrides, refused) => {
    expect(refusal(overrides)).toEqual(refused);
    expect(initial().change(content({ ...overrides, enabled: false }), ctx()).isOk()).toBe(true);
  });

  it('is not turned on in a course while a question does not say where it is reviewed', () => {
    expect(refusal({ questions: [one({ reviewArticleId: ARTICLE }), trueOrFalse()] }, 'COURSE')).toEqual(['questions', 'REVIEW', 2]);
  });

  const many = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index));
  const nth = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  it.each<[string, Partial<WrittenExam>, unknown[]]>([
    ['a mark of nothing', { passMark: 0 }, ['passMark', 'INVALID']],
    ['a mark over the whole', { passMark: 101 }, ['passMark', 'INVALID']],
    ['part of a point', { passMark: 79.5 }, ['passMark', 'INVALID']],
    ['no attempts', { attemptsPerDay: 0 }, ['attemptsPerDay', 'INVALID']],
    ['too many attempts', { attemptsPerDay: MAX_ATTEMPTS_PER_DAY + 1 }, ['attemptsPerDay', 'INVALID']],
    ['too many questions', { questions: many(MAX_EXAM_QUESTIONS + 1, (i) => trueOrFalse({ id: nth(i) })) }, ['questions', 'TOO_MANY']],
    ['a question too long', { questions: [one({ text: 'x'.repeat(MAX_QUESTION_TEXT + 1) })] }, ['questions', 'TOO_LONG', 1]],
    ['a question of two lines', { questions: [one({ text: 'Uno\nDos' })] }, ['questions', 'INVALID', 1]],
    ['an option too long', { questions: [one({ options: [right(YES, 'x'.repeat(MAX_OPTION_TEXT + 1)), wrong(NO)] })] }, ['questions', 'TOO_LONG', 1]],
    ['too many options', { questions: [several({ options: many(MAX_QUESTION_OPTIONS + 1, (i) => right(nth(i))) })] }, ['questions', 'TOO_MANY', 1]],
    ['two right options where one is asked for', { questions: [one({ options: [right(YES), right(NO)] })] }, ['questions', 'ANSWER', 1]],
    ['the same question twice', { questions: [one(), several(), one()] }, ['questions', 'INVALID', 3]],
    ['the same option twice', { questions: [one({ options: [right(YES), wrong(YES)] })] }, ['questions', 'INVALID', 1]],
    ['what is not an id', { questions: [one({ id: 'x' })] }, ['questions', 'INVALID', 1]],
    ['an option whose id is not one', { questions: [one({ options: [right('TRUE'), wrong(NO)] })] }, ['questions', 'INVALID', 1]],
  ])('refuses %s, on or off', (_, overrides, refused) => {
    expect(refusal(overrides)).toEqual(refused);
    expect(refusal({ ...overrides, enabled: false })).toEqual(refused);
  });

  it('refuses a place to review that is not an id', () => {
    expect(refusal({ enabled: false, questions: [one({ reviewArticleId: 'nada' })] }, 'COURSE')).toEqual(['questions', 'REVIEW', 1]);
  });

  describe('which exam it is', () => {
    const numbered = (exam: Exam) => [exam.number, ...exam.toSnapshot().questions.map(({ since }) => since)];
    const reworded = one({ text: '¿Qué se sube antes?' });

    it('is another one when what it asks or what it takes to pass changes, and each question knows since when it is asked this way', () => {
      const exam = written();
      expectOk(exam.change(content({ questions: [reworded, several(), trueOrFalse()] }), ctx()));
      expect(numbered(exam)).toEqual([2, 2, 1, 1]);
      expectOk(exam.change(content({ questions: [reworded, several(), trueOrFalse()], passMark: 50 }), ctx()));
      expect(numbered(exam)).toEqual([3, 2, 1, 1]);
      expectOk(exam.change(content({ questions: [reworded, trueOrFalse()], passMark: 50 }), ctx()));
      expectOk(exam.change(content({ questions: [reworded, trueOrFalse(), several()], passMark: 50 }), ctx()));
      expect(numbered(exam)).toEqual([5, 2, 1, 5]); // the one that came back was not asked meanwhile
    });

    it('is the same one when only its order, how it is taken, what it gives or where it is reviewed changes', () => {
      const exam = written();
      expectOk(exam.change(content({ certificate: true }), ctx()));
      expectOk(exam.change(content({ attemptsPerDay: 5, shuffled: true, questions: [trueOrFalse(), several({ options: [...several().options].reverse() }), one()] }), ctx()));
      expectOk(exam.change(content({ enabled: false }), ctx()));
      expect(numbered(exam)).toEqual([1, 1, 1, 1]);
      expect(exam.pullEvents().map(({ payload }) => payload)).toMatchObject([{ enabled: true, number: 1 }, { enabled: true, number: 1 }, { enabled: false, number: 1 }]);
    });

    it('spends no number while nobody was asked', () => {
      const exam = written({ enabled: false });
      expectOk(exam.change(content({ enabled: false, questions: [reworded] }), ctx()));
      expectOk(exam.change(content({ questions: [reworded, several()] }), ctx()));
      expect(numbered(exam)).toEqual([1, 1, 1]);
      expectOk(exam.change(content({ enabled: false, questions: [reworded] }), ctx()));
      expectOk(exam.change(content({ enabled: false, questions: [one()] }), ctx()));
      expect(numbered(exam)).toEqual([2, 2]); // nobody was asked the second one yet
      expect(numbered(Exam.fromSnapshot(exam.toSnapshot()))).toEqual([2, 2]);
    });
  });

  describe('corrects', () => {
    const answers = (first: string[], second: string[], third: string[]) => [{ questionId: Q1, chosen: first }, { questionId: Q2, chosen: second }, { questionId: Q3, chosen: third }];

    it('a question as right only with exactly the right options', () => {
      const exam = written();
      expect(exam.grade(answers([YES], [MAYBE, YES], ['FALSE']))).toEqual({ right: 3, total: 3, needed: 3, passed: true, missed: [] });
      expect(exam.grade(answers([YES], [YES], ['FALSE']))).toEqual({ right: 2, total: 3, needed: 3, passed: false, missed: [Q2] });
      expect(exam.grade(answers([YES], [YES, MAYBE, NO], ['FALSE'])).missed).toEqual([Q2]);
      expect(exam.grade(answers([YES, NO], [YES, MAYBE], ['TRUE'])).missed).toEqual([Q1, Q3]);
      expect(exam.grade(answers([YES.toUpperCase()], [YES, YES, MAYBE], ['FALSE'])).missed).toEqual([]);
    });

    it('what was not answered, or was answered to something else, as missed', () => {
      const exam = written();
      expect(exam.grade([])).toEqual({ right: 0, total: 3, needed: 3, passed: false, missed: [Q1, Q2, Q3] });
      expect(exam.grade([{ questionId: Q1, chosen: [YES] }, { questionId: id('ff'), chosen: [YES] }, { questionId: Q3, chosen: ['TRUE', 'FALSE'] }]).missed).toEqual([Q2, Q3]);
    });

    it.each([
      [100, 3, 3],
      [80, 3, 3],
      [80, 5, 4],
      [80, 10, 8],
      [50, 5, 3],
      [1, 3, 1],
      [67, 3, 3],
      [66, 3, 2],
    ])('with a mark of %i%%, %i questions as passed with %i right', (passMark, total, needed) => {
      const questions = many(total, (i) => trueOrFalse({ id: nth(i), answer: true }));
      const exam = written({ passMark, questions });
      const withRight = (count: number) => questions.map(({ id: questionId }, i) => ({ questionId, chosen: [i < count ? 'TRUE' : 'FALSE'] }));
      expect(exam.needed).toBe(needed);
      expect(exam.grade(withRight(needed))).toMatchObject({ needed, passed: true });
      expect(exam.grade(withRight(needed - 1)).passed).toBe(false);
    });
  });

  describe('asks a customer', () => {
    it('without a hint of what is right', () => {
      expect(written().ask(() => 0)).toEqual([
        { id: Q1, kind: 'ONE', text: '¿Qué se sube primero?', options: [{ id: YES, text: 'El plano' }, { id: NO, text: 'La foto' }] },
        { id: Q2, kind: 'SEVERAL', text: '¿Quién puede firmar?', options: [{ id: YES, text: 'Quien inspecciona' }, { id: NO, text: 'Una visita' }, { id: MAYBE, text: 'Quien dirige la obra' }] },
        { id: Q3, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [] },
      ]);
    });

    it('in random order, the questions and the options of each, when it says so', () => {
      const exam = written({ shuffled: true });
      const asked = exam.ask(() => 0);
      expect(asked.map((question) => question.id)).toEqual([Q2, Q3, Q1]);
      expect(asked[0]?.options.map((option) => option.id)).toEqual([NO, MAYBE, YES]);
      expect(exam.ask(() => 0.999).map((question) => question.id)).toEqual([Q1, Q2, Q3]);
      expect(exam.toSnapshot().questions.map((question) => question.id)).toEqual([Q1, Q2, Q3]);
    });
  });

  /** ADR-0172 §6: its rules are there once, and each language adds only the words of its questions and of their options. */
  describe('in several languages', () => {
    const english = { language: 'en', text: 'What goes up first?', options: [{ id: YES, text: 'The plan' }, { id: NO, text: 'The picture' }] } as const;
    const statement = { language: 'en', text: 'The book closes by itself.', options: [] } as const;
    const translated = (overrides: Partial<WrittenQuestion> = {}): WrittenQuestion => ({ ...one(), translations: [english], ...overrides });
    const closing: WrittenQuestion = { ...trueOrFalse(), translations: [statement] };
    const whole = (): Exam => written({ questions: [translated(), closing] });
    const change = (exam: Exam, ...questions: WrittenQuestion[]): Exam => {
      expectOk(exam.change(content({ questions }), ctx()));
      return exam;
    };
    const outdated = (exam: Exam): readonly unknown[] => exam.toSnapshot().questions.map(({ translations }) => translations.map(isOutdatedQuestion));
    const unaware: WrittenQuestion = { ...one(), translations: undefined };

    it('is asked in one of them only when all of it is said in it, and else whole in the original', () => {
      const exam = whole();
      expect([exam.asksIn('en'), exam.asksIn('es'), exam.asksIn(undefined)]).toEqual([true, false, false]);
      expect(exam.ask(() => 0, 'en')).toEqual([
        { id: Q1, kind: 'ONE', text: 'What goes up first?', options: [{ id: YES, text: 'The plan' }, { id: NO, text: 'The picture' }] },
        { id: Q3, kind: 'TRUE_FALSE', text: 'The book closes by itself.', options: [] },
      ]);
      expect(exam.questionsIn('en').map(({ text }) => text)).toEqual(['What goes up first?', 'The book closes by itself.']);
      expect(exam.ask(() => 0)).toEqual(exam.ask(() => 0, 'es'));
      for (const lacking of [
        [translated(), trueOrFalse()],
        [translated({ translations: [{ ...english, text: ' ' }] }), closing],
        [translated({ translations: [{ ...english, options: [{ id: YES, text: 'The plan' }] }] }), closing],
      ]) {
        const half = written({ questions: lacking });
        expect([half.asksIn('en'), half.ask(() => 0, 'en')]).toEqual([false, half.ask(() => 0)]);
      }
    });

    it('is the same exam however it is translated, and says that it changed', () => {
      const exam = change(written({ questions: [one(), trueOrFalse()] }), translated(), closing);
      expect([exam.number, ...exam.toSnapshot().questions.map(({ since }) => since)]).toEqual([1, 1, 1]);
      expect(exam.pullEvents().map(({ payload }) => payload)).toEqual([{ articleId: ARTICLE, productId: PRODUCT, enabled: true, number: 1 }]);
      change(exam, translated(), closing);
      expect(exam.pullEvents()).toEqual([]);
      expect(exam.grade([{ questionId: Q1, chosen: [YES] }, { questionId: Q3, chosen: ['FALSE'] }]).passed).toBe(true);
    });

    it('leaves the translation of a question to be updated once its words change, and is asked in the original until then', () => {
      const reworded = '¿Qué se sube antes?';
      const exam = change(whole(), translated({ text: reworded }), closing);
      expect([outdated(exam), exam.asksIn('en'), exam.number]).toEqual([[[true], [false]], false, 2]);
      expect(outdated(change(exam, translated({ text: reworded, reviewArticleId: COURSE }), closing))).toEqual([[true], [false]]); // saved again as it was
      expect(outdated(change(exam, translated({ text: reworded, translations: [{ ...english, text: 'What goes up before?' }] }), closing))).toEqual([[false], [false]]);
      expect(exam.asksIn('en')).toBe(true);
      change(exam, translated({ options: [right(YES, 'El plano nuevo'), wrong(NO, 'La foto')] }), closing);
      expect(outdated(exam)).toEqual([[true], [false]]);
    });

    it('takes the word of whoever says that a translation is still up to date, also as they change the question', () => {
      const confirmed = translated({ text: '¿Qué se sube antes?', translations: [{ ...english, confirmed: true }] });
      expect(outdated(change(whole(), confirmed, closing))).toEqual([[false], [false]]);
      expect(outdated(change(change(whole(), translated({ text: '¿Qué se sube antes?' }), closing), confirmed, closing))).toEqual([[false], [false]]);
    });

    it('wants every word that changed corrected: adding what was missing, or correcting another one, is not that', () => {
      const three = [right(YES, 'El plano'), wrong(NO, 'La foto'), wrong(MAYBE, 'El acta')];
      const said = { ...english, options: [...english.options, { id: MAYBE, text: 'The record' }] };
      const exam = change(whole(), translated({ text: '¿Qué se sube antes?', options: three, translations: [said] }), closing);
      expect(outdated(exam)).toEqual([[true], [false]]);
      expect(outdated(change(whole(), translated({ options: three, translations: [said] }), closing))).toEqual([[false], [false]]); // nothing it said before changed
    });

    it('wants them corrected too when the question changed some time before: one of them does not stand for the others', () => {
      const reworded = translated({ text: '¿Qué se sube antes?', options: [right(YES, 'El acta'), wrong(NO, 'La foto')] });
      const exam = change(whole(), reworded, closing);
      const asked = { ...english, text: 'What goes up before?' };
      change(exam, { ...reworded, translations: [asked] }, closing);
      expect([outdated(exam), exam.asksIn('en')]).toEqual([[[true], [false]], false]);
      change(exam, { ...reworded, translations: [{ ...asked, options: [{ id: YES, text: 'The record' }, english.options[1]] }] }, closing);
      expect([outdated(exam), exam.asksIn('en')]).toEqual([[[false], [false]], true]);
    });

    it('does not mind what is right, in which order, nor an option that is taken away', () => {
      const swapped = translated({ options: [right(NO, 'La foto'), wrong(YES, 'El plano')] });
      const exam = change(whole(), swapped, closing);
      expect([outdated(exam), exam.asksIn('en')]).toEqual([[[false], [false]], true]);
      expect(exam.toSnapshot().questions[0]?.translations[0]?.options.map(({ id: optionId }) => optionId)).toEqual([NO, YES]);
      const several3 = { ...several(), translations: [{ ...english, options: [...english.options, { id: MAYBE, text: 'x' }] }] };
      const fewer = change(written({ questions: [several3] }), { ...several3, options: several().options.slice(0, 2) });
      expect([fewer.toSnapshot().questions[0]?.translations[0]?.options, fewer.asksIn('en')]).toEqual([english.options, true]);
    });

    it('keeps its translations when whoever saves it does not know of them', () => {
      const exam = change(whole(), unaware, closing);
      expect([exam.asksIn('en'), exam.peekEvents()]).toEqual([true, []]);
      expect(outdated(change(exam, { ...unaware, text: '¿Qué se sube antes?' }, closing))).toEqual([[true], [false]]);
    });

    it('forgets one that says nothing', () => {
      const exam = change(whole(), translated({ translations: [{ language: 'en', text: ' ', options: [{ id: YES, text: '' }] }] }), closing);
      expect(exam.toSnapshot().questions[0]?.translations).toEqual([]);
    });

    it.each<[string, NonNullable<WrittenQuestion['translations']>, unknown[]]>([
      ['a language twice', [english, english], ['questions', 'INVALID', 1]],
      ['a language the academy does not speak', [{ ...english, language: 'fr' as 'en' }], ['questions', 'INVALID', 1]],
      ['words of two lines', [{ ...english, text: 'One\nTwo' }], ['questions', 'INVALID', 1]],
      ['too many words', [{ ...english, text: 'x'.repeat(MAX_QUESTION_TEXT + 1) }], ['questions', 'TOO_LONG', 1]],
      ['an option with too many words', [{ ...english, options: [{ id: YES, text: 'x'.repeat(MAX_OPTION_TEXT + 1) }] }], ['questions', 'TOO_LONG', 1]],
    ])('refuses %s', (_, translations, refused) => {
      expect(refusal({ questions: [translated({ translations })] })).toEqual(refused);
    });
  });
});
