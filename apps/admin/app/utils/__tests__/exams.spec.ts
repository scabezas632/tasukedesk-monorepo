import { describe, expect, it, vi } from 'vitest';
import type { Exam, ExamArticle } from '@tasuke/sdk';
import { answersNeeded, examActions, examContent, examFaults, examForm, examTranslationState, isOftenMissed, newQuestion, questionOfKind, reworded, sameExam, translationState, withOptionWords, withoutConfirmed, withRight, withWords, wordsIn } from '../exams';
import type { KnowledgeApi } from '../articles';
import type { ExamForm, QuestionForm } from '../exams';

const option = (id: string, text: string, right = false) => ({ id, text, right });
const question = (overrides: Partial<QuestionForm> = {}): QuestionForm => ({ id: 'q1', kind: 'ONE', text: '¿Quién invita?', options: [option('o1', 'El administrador', true), option('o2', 'Cualquiera')], answer: null, reviewArticleId: null, translations: [], ...overrides });
const form = (overrides: Partial<ExamForm> = {}): ExamForm => ({ enabled: true, passMark: '80', attemptsPerDay: '3', shuffled: true, certificate: false, questions: [question()], ...overrides });
const articles: ExamArticle[] = [{ id: 'x1', title: 'Entrar', published: true }, { id: 'x2', title: 'Cobros', published: false }];

describe('the form of an exam (ADR-0170 §6)', () => {
  it('is what the API has, as it is typed, and goes back whole', () => {
    const exam = { id: 'x1', kind: 'ARTICLE', enabled: false, passMark: 75, attemptsPerDay: 2, shuffled: false, certificate: true, questions: [{ ...question(), asked: 4, missed: 1 }] } as unknown as Exam;
    const read = examForm(exam);
    expect(read).toEqual(form({ enabled: false, passMark: '75', attemptsPerDay: '2', shuffled: false, certificate: true }));
    expect(examContent(read)).toEqual({ enabled: false, passMark: 75, attemptsPerDay: 2, shuffled: false, certificate: true, questions: [question()] });
    read.questions[0]!.options[0]!.text = 'Otra cosa';
    expect(exam.questions[0]!.options[0]!.text).toBe('El administrador'); // what the page read stays as it was
  });

  it('sends of a question only what its kind has', () => {
    const sent = examContent(form({ questions: [question({ kind: 'TRUE_FALSE', answer: false }), question({ id: 'q2', answer: true })] })).questions;
    expect(sent.map(({ options, answer }) => [options.length, answer])).toEqual([[0, false], [2, null]]);
  });

  it('is another one when anything of it changes, and the same with what its kind does not have', () => {
    expect(sameExam(form(), form())).toBe(true);
    expect(sameExam(form(), form({ questions: [question({ answer: true })] }))).toBe(true);
    const changes: Array<Partial<ExamForm>> = [
      { enabled: false },
      { passMark: '' },
      { attemptsPerDay: '1' },
      { shuffled: false },
      { certificate: true },
      { questions: [] },
      { questions: [question({ text: 'x' })] },
      { questions: [question({ options: [option('o2', 'Cualquiera'), option('o1', 'El administrador', true)] })] },
      { questions: [question({ reviewArticleId: 'x1' })] },
    ];
    for (const change of changes) expect([change, sameExam(form(), form(change))]).toEqual([change, false]);
  });

  it('says how many right answers its mark takes', () => {
    expect([[80, 5], [80, 4], [1, 3], [100, 7], [55, 20]].map(([mark, count]) => answersNeeded(mark!, count!))).toEqual([4, 4, 1, 7, 11]);
  });
});

describe('what is wrong with an exam before it is sent', () => {
  it('is nothing in a whole one, nor in one half written that is off', () => {
    expect(examFaults(form(), 'article', [])).toEqual({ byQuestion: {} });
    const half = [question({ text: '', options: [option('o1', '')] }), question({ id: 'q2', kind: 'TRUE_FALSE' })];
    expect(examFaults(form({ enabled: false, questions: half }), 'course', articles)).toEqual({ byQuestion: {} });
    expect(examFaults(form({ enabled: false, questions: [] }), 'article', [])).toEqual({ byQuestion: {} });
  });

  it.each(['', '0', '101', '80.5', 'x', '-1'])('is a mark or a number of attempts that is no whole number in range: «%s»', (typed) => {
    const attempts = typed === '101' ? '11' : typed;
    expect(examFaults(form({ enabled: false, passMark: typed, attemptsPerDay: attempts }), 'article', [])).toEqual({ passMark: 'INVALID', attemptsPerDay: 'INVALID', byQuestion: {} });
  });

  it('is, once the customers are asked for it, having no question, or one they could not answer', () => {
    expect(examFaults(form({ questions: [] }), 'article', [])).toEqual({ questions: 'REQUIRED', byQuestion: {} });
    const wrong = [
      question({ id: 'a', text: ' ' }),
      question({ id: 'b', options: [option('o1', 'Una', true)] }),
      question({ id: 'c', options: [option('o1', 'Una', true), option('o2', ' ')] }),
      question({ id: 'd', kind: 'SEVERAL', options: [option('o1', 'Una'), option('o2', 'Otra')] }),
      question({ id: 'e', kind: 'TRUE_FALSE' }),
      question({ id: 'f', kind: 'TRUE_FALSE', answer: false }),
    ];
    expect(examFaults(form({ questions: wrong }), 'article', []).byQuestion).toEqual({ a: { text: 'REQUIRED' }, b: { options: 'OPTIONS' }, c: { options: 'OPTIONS' }, d: { options: 'ANSWER' }, e: { options: 'ANSWER' } });
  });

  it('is, in a course the customers are asked for, a question with nowhere to review it, or with an article that left the course', () => {
    const [nowhere, gone, here] = [question({ id: 'a' }), question({ id: 'b', reviewArticleId: 'x9' }), question({ id: 'c', reviewArticleId: 'x2' })];
    expect(examFaults(form({ questions: [nowhere, gone, here] }), 'course', articles).byQuestion).toEqual({ a: { review: 'REVIEW' }, b: { review: 'REVIEW' } });
    expect(examFaults(form({ enabled: false, questions: [nowhere, gone, here] }), 'course', articles).byQuestion).toEqual({});
  });

  it('counts characters as the API does, also while it is off', () => {
    const long = [question({ id: 'a', text: 'x'.repeat(301) }), question({ id: 'b', options: [option('o1', 'x'.repeat(201), true), option('o2', 'y')] }), question({ id: 'c', text: '😀'.repeat(300) })];
    expect(examFaults(form({ enabled: false, questions: long }), 'article', []).byQuestion).toEqual({ a: { text: 'TOO_LONG' }, b: { options: 'TOO_LONG' } });
  });
});

describe('writing a question', () => {
  it('starts with two options and nothing right, and reviewed in the only article there is', () => {
    const first = newQuestion([]);
    expect(first).toMatchObject({ kind: 'ONE', text: '', answer: null, reviewArticleId: null, options: [{ text: '', right: false }, { text: '', right: false }] });
    expect(new Set([first.id, ...first.options.map(({ id }) => id), newQuestion([]).id]).size).toBe(4);
    expect(newQuestion([articles[0]!]).reviewArticleId).toBe('x1');
    expect(newQuestion(articles).reviewArticleId).toBeNull();
  });

  it('has one right option, or as many as it takes, by its kind', () => {
    const rights = ({ options }: QuestionForm) => options.filter(({ right }) => right).map(({ id }) => id);
    expect(rights(withRight(question(), 'o2', true))).toEqual(['o2']);
    const several = withRight(question({ kind: 'SEVERAL' }), 'o2', true);
    expect(rights(several)).toEqual(['o1', 'o2']);
    expect(rights(withRight(several, 'o1', false))).toEqual(['o2']);
    expect(rights(questionOfKind(several, 'ONE'))).toEqual(['o1']); // the first of them stays
    expect(questionOfKind(several, 'TRUE_FALSE').options).toHaveLength(2); // they come back with its kind
  });
});

describe('the calls of an exam', () => {
  it('reads and saves that of an article or of a course, at the version it names', async () => {
    const api = vi.fn<KnowledgeApi>(() => Promise.resolve({ version: 1 }));
    const actions = examActions(api, 'course', 'r/1');
    await actions.read();
    expect(await actions.save(0, examContent(form()))).toEqual({ ok: true, version: 1 });
    expect(api.mock.calls).toEqual([['/api/knowledge/exams/course/r%2F1'], ['/api/knowledge/exams/course/r%2F1', { method: 'PUT', body: { ...examContent(form()), expectedVersion: 0 } }]]);
  });

  it('answers a refusal with its field, its reason and which question it is about', async () => {
    const refusing = (problem: object) => examActions(() => Promise.reject(Object.assign(new Error('x'), { data: { data: { code: 'INVALID_EXAM', ...problem } } })), 'article', 'x1');
    expect(await refusing({ field: 'questions', reason: 'REVIEW', question: 3 }).save(1, examContent(form()))).toEqual({ ok: false, code: 'INVALID_EXAM', field: 'questions', reason: 'REVIEW', question: 3 });
    expect(await refusing({ field: 'passMark', reason: 'INVALID', question: 'three' }).save(1, examContent(form()))).toEqual({ ok: false, code: 'INVALID_EXAM', field: 'passMark', reason: 'INVALID' });
    await expect(refusing({}).read()).rejects.toThrow();
  });
});

describe('which question to correct', () => {
  it('is one that at least half of those asked missed, and at least two people', () => {
    expect([[1, 1], [3, 1], [4, 2], [5, 2], [3, 2]].map(([asked, missed]) => isOftenMissed({ asked: asked!, missed: missed! }))).toEqual([false, false, true, false, true]);
  });
});

/** ADR-0172 §6: what a question says in another language than that of its article or course. */
describe('a question in another language', () => {
  const english = { language: 'en' as const, text: 'Who invites?', options: [{ id: 'o1', text: 'The administrator' }, { id: 'o2', text: 'Anyone' }] };
  const saved = (overrides: Partial<QuestionForm> = {}, outdated = false) => ({ ...question(overrides), asked: 0, missed: 0, translations: [{ ...english, outdated }] });
  const translated = (overrides: Partial<QuestionForm> = {}): QuestionForm => question({ translations: [english], ...overrides });

  it('has a text for each of its options, empty until somebody writes it', () => {
    expect(wordsIn(question(), 'en')).toEqual({ text: '', options: [{ id: 'o1', text: '' }, { id: 'o2', text: '' }] });
    const written = withOptionWords(withWords(question(), 'en', 'Who invites?'), 'en', 'o2', 'Anyone');
    expect(wordsIn(written, 'en')).toEqual({ text: 'Who invites?', options: [{ id: 'o1', text: '' }, { id: 'o2', text: 'Anyone' }] });
    expect(wordsIn({ ...translated(), options: [option('o3', 'Nadie'), option('o1', 'El administrador', true)] }, 'en').options).toEqual([{ id: 'o3', text: '' }, { id: 'o1', text: 'The administrator' }]);
    expect(wordsIn(translated({ kind: 'TRUE_FALSE' }), 'en')).toEqual({ text: 'Who invites?', options: [] });
  });

  it('is sent with what it has, and nothing when it says nothing', () => {
    const [blank, half, trueOrFalse] = examContent(form({ questions: [withWords(translated({ translations: [] }), 'en', ' '), withWords(question(), 'en', 'Who?'), translated({ kind: 'TRUE_FALSE', answer: true })] })).questions;
    expect(blank?.translations).toEqual([]);
    expect(half?.translations).toEqual([{ language: 'en', text: 'Who?', options: [{ id: 'o1', text: '' }, { id: 'o2', text: '' }] }]);
    expect(trueOrFalse?.translations).toEqual([{ language: 'en', text: 'Who invites?', options: [] }]);
  });

  it('makes another exam when it changes, never when it is read', () => {
    const read = examForm({ ...form(), passMark: 80, attemptsPerDay: 3, questions: [saved({}, true)] });
    expect(sameExam(read, form({ questions: [translated()] }))).toBe(true);
    expect(sameExam(read, form({ questions: [withWords(translated(), 'en', 'Who may invite?')] }))).toBe(false);
    expect(sameExam(form(), form({ questions: [withWords(question(), 'en', '')] }))).toBe(true);
  });

  it('is none in the language of its article, which may have changed since', () => {
    const exam = { ...form(), language: 'en', questions: [saved()] } as unknown as Exam;
    expect([examForm(exam).questions[0]?.translations, examForm({ ...exam, language: 'es' }).questions[0]?.translations]).toEqual([[], [english]]);
  });

  it('is missing, partial, whole, or left behind by what the question says now, as the API judges it', () => {
    const state = (now: QuestionForm, before: ReturnType<typeof saved> | undefined = saved()) => translationState(now, 'en', before);
    expect([state(question(), undefined), state(withWords(question(), 'en', 'Who?'), undefined), state(translated(), undefined), state(translated())]).toEqual(['missing', 'partial', 'whole', 'whole']);
    const reworded = translated({ text: '¿Quién puede invitar?' });
    expect([state(reworded), state(withWords(reworded, 'en', 'Who can invite?'))]).toEqual(['outdated', 'whole']);
    const otherOption = translated({ options: [option('o1', 'La administradora', true), option('o2', 'Cualquiera')] });
    expect([state(otherOption), state(withWords(otherOption, 'en', 'Who can invite?')), state(withOptionWords(otherOption, 'en', 'o1', 'The admin'))]).toEqual(['outdated', 'outdated', 'whole']);
    expect(state(translated({ options: [...question().options, option('o3', 'Nadie')] }))).toBe('partial');
    expect([state(translated(), saved({}, true)), state(withWords(translated(), 'en', 'Who can invite?'), saved({}, true))]).toEqual(['outdated', 'whole']);
  });

  it('still holds when somebody says so, until the question changes again or it is saved', () => {
    const confirmed = translated({ translations: [{ ...english, confirmed: true }] });
    expect(translationState(confirmed, 'en', saved({}, true))).toBe('whole');
    expect(examContent(form({ questions: [confirmed] })).questions[0]?.translations).toEqual([{ ...english, confirmed: true }]);
    expect(sameExam(form({ questions: [confirmed] }), form({ questions: [translated()] }))).toBe(false);
    expect(reworded(confirmed, { ...confirmed, reviewArticleId: 'x1' }).translations[0]?.confirmed).toBe(true);
    expect(reworded(confirmed, { ...confirmed, text: 'Otra' }).translations).toEqual([english]);
    const both = form({ questions: [confirmed, { ...confirmed, id: 'q2' }] });
    expect(withoutConfirmed(both, form({ questions: [confirmed] })).questions.map(({ translations }) => translations[0]?.confirmed)).toEqual([undefined, true]);
  });

  it('is part of an exam that is as far as the least of its questions', () => {
    const state = (...questions: QuestionForm[]) => examTranslationState(questions, 'en', [saved()]);
    expect([state(), state(question()), state(question(), translated({ id: 'q2' })), state(translated())]).toEqual([undefined, 'missing', 'partial', 'whole']);
    expect(state(translated({ text: 'Otra' }), question({ id: 'q2' }))).toBe('outdated');
  });

  it('is too long as the question is, also while the exam is off', () => {
    const long = [withWords(question(), 'en', 'x'.repeat(301)), withOptionWords(question({ id: 'b' }), 'en', 'o1', 'x'.repeat(201)), withWords(question({ id: 'c' }), 'en', 'x'.repeat(300))];
    expect(examFaults(form({ enabled: false, questions: long }), 'article', []).byQuestion).toEqual({ q1: { translation: 'TOO_LONG' }, b: { translation: 'TOO_LONG' } });
  });
});
