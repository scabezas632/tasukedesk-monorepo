import { describe, expect, it } from 'vitest';
import type { SuggestableArticle } from '../article.repository.js';
import { accomplishmentsOf, lastDayOf, subjectsOf } from '../company-progress.js';
import type { OfferedAcademy } from '../company-progress.js';
import type { PublishedCourse } from '../course.repository.js';
import { NO_PROGRESS } from '../learning-progress.js';
import type { LearningProgress } from '../learning-progress.js';

const day = (date: number): Date => new Date(Date.UTC(2027, 0, date));
const article = (id: string): SuggestableArticle => ({ id, number: 5, mattersSince: 0, title: `Sobre ${id}`, summary: 's', topicIds: [], language: 'es', video: null, publishedAt: day(1), reviewOn: '2027-07-01', translations: [] });
const course = (overrides: Partial<PublishedCourse> = {}): PublishedCourse => ({ id: 'course', productId: 'help', title: 'Primeros pasos', description: 'd', audience: '', articleIds: ['enter', 'keys'], certificate: true, language: 'es', translations: [], sections: [], image: null, ...overrides });
const academy = (overrides: Partial<OfferedAcademy> = {}): OfferedAcademy => ({ articles: new Map([['help', [article('enter'), article('keys')]], ['billing', [article('pay')]]]), courses: [course()], learningPaths: [], exams: new Map(), ...overrides });
const endsWithExam = { exams: new Map([['course', { id: 'course', questionCount: 2, passMark: 80 }]]) };
/** The articles they completed, the courses they finished and the exams they passed, each on the day given. */
const did = (articles: Readonly<Record<string, number>>, courses: Readonly<Record<string, number>> = {}, exams: Readonly<Record<string, number>> = {}): LearningProgress => ({
  articles: new Map(Object.entries(articles).map(([id, date]) => [id, { number: 2, completedAt: day(date) }])),
  courses: new Map(Object.entries(courses).map(([id, date]) => [id, day(date)])),
  learningPaths: new Map(),
  exams: new Map(Object.entries(exams).map(([id, date]) => [id, { number: 3, passedAt: day(date) }])),
});

/** ADR-0170 §10: «Su empresa ve qué completó o aprobó, y cuándo». */
describe('what a person did, as their company sees it', () => {
  it('is what they completed and what they passed, each with its day and nothing else, the last one first', () => {
    expect(accomplishmentsOf(academy(), did({ enter: 2, pay: 4 }, {}, { pay: 4 }))).toEqual({
      learningPaths: [],
      courses: [],
      articles: [{ id: 'pay', title: 'Sobre pay', completedAt: day(4), passedAt: day(4) }, { id: 'enter', title: 'Sobre enter', completedAt: day(2), passedAt: null }],
    });
    expect(accomplishmentsOf(academy(), NO_PROGRESS)).toEqual({ learningPaths: [], courses: [], articles: [] });
  });

  it('puts by title what they did the same day', () => {
    expect(accomplishmentsOf(academy(), did({ pay: 2, keys: 2, enter: 2 })).articles.map(({ id }) => id)).toEqual(['enter', 'keys', 'pay']);
  });

  it.each<[string, Partial<OfferedAcademy>, LearningProgress, number | null, number | null]>([
    ['finished', {}, did({ enter: 2, keys: 5 }), 5, null],
    ['finished before an article was added', {}, did({ enter: 2 }, { course: 3 }), 3, null],
    ['finished with its exam', endsWithExam, did({ enter: 2, keys: 5 }, {}, { course: 6 }), 6, 6],
    ['finished before it asked for an exam, which they passed later', endsWithExam, did({ enter: 2, keys: 5 }, { course: 5 }, { course: 8 }), 5, 8],
    ['whose exam they passed first of all', endsWithExam, did({ enter: 2 }, {}, { course: 3 }), null, 3],
    ['whose exam they passed while it had one', {}, did({ enter: 2 }, {}, { course: 3 }), null, 3],
  ])('is a course %s', (_name, offered, progress, completed, passed) => {
    expect(accomplishmentsOf(academy(offered), progress).courses).toEqual([{ id: 'course', title: 'Primeros pasos', completedAt: completed === null ? null : day(completed), passedAt: passed === null ? null : day(passed) }]);
  });

  it('is no course they are in the middle of', () => {
    expect(accomplishmentsOf(academy(), did({ enter: 2 })).courses).toEqual([]);
    expect(accomplishmentsOf(academy(endsWithExam), did({ enter: 2, keys: 5 })).courses).toEqual([]);
  });

  it('is nothing that no customer reads now', () => {
    const all = did({ enter: 2, keys: 5, gone: 6 }, { course: 5, old: 6 }, { gone: 6, old: 6 });
    expect(accomplishmentsOf(academy({ courses: [course({ articleIds: ['gone'] })] }), all)).toMatchObject({ courses: [], articles: [{ id: 'keys' }, { id: 'enter' }] });
  });

  it('knows the last day they did anything', () => {
    expect(lastDayOf(accomplishmentsOf(academy(), did({ enter: 2, pay: 4 }, { course: 3 }, { course: 9 })))).toEqual(day(9));
    expect(lastDayOf(accomplishmentsOf(academy(), did({ enter: 2 })))).toEqual(day(2));
    expect(lastDayOf(accomplishmentsOf(academy(), NO_PROGRESS))).toBeNull();
  });
});

/** ADR-0170 §10: the same facts by course and by article, for whoever wants to know how one of them goes. */
describe('what the people of a company did, by course and by article', () => {
  const of = (...everybody: readonly LearningProgress[]) => subjectsOf(everybody.map((progress) => accomplishmentsOf(academy(), progress)));

  it('is each thing once, with how many completed it, how many passed its exam and the last day any of them did', () => {
    expect(of(did({ enter: 2, keys: 5 }), did({ enter: 4 }, {}, { enter: 4, course: 8 }), did({ enter: 3 }))).toEqual([
      { kind: 'COURSE', id: 'course', title: 'Primeros pasos', completedCount: 1, passedCount: 1, lastAt: day(8) },
      { kind: 'ARTICLE', id: 'enter', title: 'Sobre enter', completedCount: 3, passedCount: 1, lastAt: day(4) },
      { kind: 'ARTICLE', id: 'keys', title: 'Sobre keys', completedCount: 1, passedCount: 0, lastAt: day(5) },
    ]);
  });

  it('is the courses first, each kind by title, whoever did more and whenever they did', () => {
    const courses = [course({ id: 'z', title: 'Ventas', articleIds: ['pay'] }), course({ id: 'a', title: 'Álbum', articleIds: ['pay'] }), course({ id: 'm', title: 'Mesa', articleIds: ['pay'] })];
    const everybody = [did({ pay: 2, enter: 9 }), did({ pay: 3 })].map((progress) => accomplishmentsOf(academy({ courses }), progress));
    expect(subjectsOf(everybody).map(({ id }) => id)).toEqual(['a', 'm', 'z', 'enter', 'pay']);
  });

  it('is nothing that nobody did', () => {
    expect(of()).toEqual([]);
    expect(of(NO_PROGRESS, did({ gone: 3 }))).toEqual([]);
  });
});
