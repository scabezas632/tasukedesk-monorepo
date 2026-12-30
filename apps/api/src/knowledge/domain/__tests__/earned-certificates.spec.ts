import { describe, expect, it } from 'vitest';
import type { SuggestableArticle } from '../article.repository.js';
import { earnedCertificates } from '../earned-certificates.js';
import type { CertifyingAcademy } from '../earned-certificates.js';
import type { PublishedCourse } from '../course.repository.js';
import type { LearningProgress } from '../learning-progress.js';

const day = (date: number): Date => new Date(Date.UTC(2027, 0, date));
const article = (id: string): SuggestableArticle => ({ id, number: 5, mattersSince: 0, title: `Sobre ${id}`, summary: 's', topicIds: [], language: 'es', video: null, publishedAt: day(1), reviewOn: '2027-07-01', translations: [] });
const course = (overrides: Partial<PublishedCourse> = {}): PublishedCourse => ({ id: 'course', productId: 'help', title: 'Primeros pasos', description: 'd', audience: '', articleIds: ['enter', 'keys'], certificate: true, language: 'es', translations: [], sections: [], image: null, ...overrides });
/** The articles they completed, the courses they finished and the exams they passed, each on the day given; an exam with which one it was. */
const did = (articles: Readonly<Record<string, number>>, courses: Readonly<Record<string, number>> = {}, exams: Readonly<Record<string, readonly [number, number]>> = {}): LearningProgress => ({
  articles: new Map(Object.entries(articles).map(([id, date]) => [id, { number: 5, completedAt: day(date) }])),
  courses: new Map(Object.entries(courses).map(([id, date]) => [id, day(date)])),
  learningPaths: new Map(),
  exams: new Map(Object.entries(exams).map(([id, [date, number]]) => [id, { number, passedAt: day(date) }])),
});
const academy = (overrides: Partial<CertifyingAcademy> = {}): CertifyingAcademy => ({
  names: new Map([['help', 'Academia']]),
  articles: new Map([['help', [article('enter'), article('keys')]]]),
  certifying: new Set(['enter']),
  courses: [course()],
  learningPaths: [],
  exams: new Map(),
  ...overrides,
});
const endsWithExam = { exams: new Map([['course', { id: 'course', questionCount: 2, passMark: 80 }]]) };

/** ADR-0170 §7, §8: what somebody did that gives a certificate now. */
describe('the certificates a person earned', () => {
  it('are of the articles whose exam they passed, with which one it was', () => {
    expect(earnedCertificates(academy(), did({ enter: 3 }, {}, { enter: [3, 2] }))).toEqual([{ productId: 'help', kind: 'ARTICLE', subjectId: 'enter', title: 'Sobre enter', academyName: 'Academia', examNumber: 2, earnedAt: day(3) }]);
    expect(earnedCertificates(academy(), did({ enter: 3 }))).toEqual([]); // completed before it asked for one
    expect(earnedCertificates(academy({ certifying: new Set() }), did({ enter: 3 }, {}, { enter: [3, 2] }))).toEqual([]);
    expect(earnedCertificates(academy({ articles: new Map([['help', [article('keys')]]]) }), did({ enter: 3 }, {}, { enter: [3, 2] }))).toEqual([]); // no customer reads it now
  });

  it('are of the courses they finished, without an exam', () => {
    const finished = { productId: 'help', kind: 'COURSE', subjectId: 'course', title: 'Primeros pasos', academyName: 'Academia', examNumber: null, earnedAt: day(4) };
    expect(earnedCertificates(academy(), did({ enter: 2, keys: 4 }))).toEqual([finished]);
    expect(earnedCertificates(academy(), did({ enter: 2 }, { course: 4 }))).toEqual([finished]); // an article was added since
    expect(earnedCertificates(academy(), did({ enter: 2 }))).toEqual([]);
    expect(earnedCertificates(academy({ courses: [course({ certificate: false })] }), did({ enter: 2, keys: 4 }))).toEqual([]);
    expect(earnedCertificates(academy({ articles: new Map() }), did({}, { course: 4 }))).toEqual([]); // there is nothing to read in it now
  });

  it.each([
    ['the exam it ends with was the last thing they did', did({ enter: 2, keys: 4 }, {}, { course: [7, 3] }), 7],
    ['an article was', did({ enter: 2, keys: 9 }, {}, { course: [7, 3] }), 9],
    ['they had finished it before it asked for one', did({ enter: 2, keys: 4 }, { course: 4 }, { course: [7, 3] }), 7],
  ])('say the exam of a course they passed, from the day it was all done: %s', (_, progress, date) => {
    expect(earnedCertificates(academy(endsWithExam), progress)).toMatchObject([{ kind: 'COURSE', examNumber: 3, earnedAt: day(date) }]);
  });

  it('wait for the exam of the course', () => {
    expect(earnedCertificates(academy(endsWithExam), did({ enter: 2, keys: 4 }))).toEqual([]);
    expect(earnedCertificates(academy(endsWithExam), did({ enter: 2, keys: 4 }, { course: 4 }))).toMatchObject([{ examNumber: null, earnedAt: day(4) }]); // finished before it asked for one
  });

  /** ADR-0172 §5. */
  describe('are titled in the language they were earned in', () => {
    const inEnglish = (id: string): SuggestableArticle => ({ ...article(id), translations: [{ language: 'en', number: 6, mattersSince: 0, title: `About ${id}`, summary: 's' }] });
    const english = { language: 'en', title: 'First steps', description: 'd', audience: '' } as const;
    const both = academy({ articles: new Map([['help', [inEnglish('enter'), inEnglish('keys')]]]), courses: [course({ translations: [english] })], exams: endsWithExam.exams });
    const titles = (of: CertifyingAcademy, progress: LearningProgress): readonly string[] => earnedCertificates(of, progress).map(({ title }) => title);
    const read = (id: string, date: number, language?: 'es' | 'en') => [id, { number: 5, completedAt: day(date), language }] as const;
    const passed = (id: string, date: number, language?: 'es' | 'en') => [id, { number: 1, passedAt: day(date), language }] as const;

    it('that of an article, in the one they passed its exam in', () => {
      const pass = (language?: 'es' | 'en'): LearningProgress => ({ ...did({}), exams: new Map([passed('enter', 3, language)]) });
      expect([titles(both, pass('en')), titles(both, pass('es')), titles(both, pass())]).toEqual([['About enter'], ['Sobre enter'], ['Sobre enter']]);
      expect(titles(academy(), pass('en'))).toEqual(['Sobre enter']); // no customer reads it in English any more
    });

    it('that of a course, in the one of the last thing they did in it', () => {
      const without = { ...both, exams: new Map<string, never>() };
      expect(titles(without, { ...did({}), articles: new Map([read('enter', 2, 'es'), read('keys', 4, 'en')]) })).toEqual(['First steps']);
      expect(titles(without, { ...did({}), articles: new Map([read('enter', 4), read('keys', 2, 'en')]) })).toEqual(['Primeros pasos']);
      const articles = new Map([read('enter', 2, 'es'), read('keys', 4, 'es')]);
      expect(titles(both, { ...did({}), articles, exams: new Map([passed('course', 7, 'en')]) })).toEqual(['First steps']);
      expect(titles(both, { ...did({}), articles: new Map([read('enter', 2, 'es'), read('keys', 9, 'es')]), exams: new Map([passed('course', 7, 'en')]) })).toEqual(['Primeros pasos']);
    });
  });

  it('are of the academies that have a name, each with its own', () => {
    const both = academy({
      names: new Map([['help', 'Academia'], ['billing', 'Escuela']]),
      articles: new Map([['help', [article('enter'), article('keys')]], ['billing', [article('pay')]], ['unnamed', [article('see')]]]),
      certifying: new Set(['enter', 'pay', 'see']),
      courses: [course({ productId: 'unnamed', articleIds: ['see'] })],
    });
    const everything = did({ enter: 1, pay: 1, see: 1 }, { course: 1 }, { enter: [1, 1], pay: [1, 1], see: [1, 1] });
    expect(earnedCertificates(both, everything).map(({ subjectId, academyName }) => [subjectId, academyName])).toEqual([['enter', 'Academia'], ['pay', 'Escuela']]);
  });
});
