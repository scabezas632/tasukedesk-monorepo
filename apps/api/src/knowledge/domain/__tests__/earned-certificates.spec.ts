import { describe, expect, it } from 'vitest';
import type { SuggestableArticle } from '../article.repository.js';
import { earnedCertificates } from '../earned-certificates.js';
import type { CertifyingAcademy } from '../earned-certificates.js';
import type { PublishedPath } from '../learning-path.repository.js';
import type { LearningProgress } from '../learning-progress.js';

const day = (date: number): Date => new Date(Date.UTC(2027, 0, date));
const article = (id: string): SuggestableArticle => ({ id, number: 5, mattersSince: 0, title: `Sobre ${id}`, summary: 's', topicIds: [], language: 'es', publishedAt: day(1), reviewOn: '2027-07-01', translations: [] });
const path = (overrides: Partial<PublishedPath> = {}): PublishedPath => ({ id: 'path', productId: 'help', title: 'Primeros pasos', description: 'd', articleIds: ['enter', 'keys'], certificate: true, ...overrides });
/** The articles they completed, the paths they finished and the exams they passed, each on the day given; an exam with which one it was. */
const did = (articles: Readonly<Record<string, number>>, paths: Readonly<Record<string, number>> = {}, exams: Readonly<Record<string, readonly [number, number]>> = {}): LearningProgress => ({
  articles: new Map(Object.entries(articles).map(([id, date]) => [id, { number: 5, completedAt: day(date) }])),
  paths: new Map(Object.entries(paths).map(([id, date]) => [id, day(date)])),
  exams: new Map(Object.entries(exams).map(([id, [date, number]]) => [id, { number, passedAt: day(date) }])),
});
const academy = (overrides: Partial<CertifyingAcademy> = {}): CertifyingAcademy => ({
  names: new Map([['help', 'Academia']]),
  articles: new Map([['help', [article('enter'), article('keys')]]]),
  certifying: new Set(['enter']),
  paths: [path()],
  exams: new Map(),
  ...overrides,
});
const endsWithExam = { exams: new Map([['path', { id: 'path', questionCount: 2, passMark: 80 }]]) };

/** ADR-0170 §7, §8: what somebody did that gives a certificate now. */
describe('the certificates a person earned', () => {
  it('are of the articles whose exam they passed, with which one it was', () => {
    expect(earnedCertificates(academy(), did({ enter: 3 }, {}, { enter: [3, 2] }))).toEqual([{ productId: 'help', kind: 'ARTICLE', subjectId: 'enter', title: 'Sobre enter', academyName: 'Academia', examNumber: 2, earnedAt: day(3) }]);
    expect(earnedCertificates(academy(), did({ enter: 3 }))).toEqual([]); // completed before it asked for one
    expect(earnedCertificates(academy({ certifying: new Set() }), did({ enter: 3 }, {}, { enter: [3, 2] }))).toEqual([]);
    expect(earnedCertificates(academy({ articles: new Map([['help', [article('keys')]]]) }), did({ enter: 3 }, {}, { enter: [3, 2] }))).toEqual([]); // no customer reads it now
  });

  it('are of the paths they finished, without an exam', () => {
    const finished = { productId: 'help', kind: 'PATH', subjectId: 'path', title: 'Primeros pasos', academyName: 'Academia', examNumber: null, earnedAt: day(4) };
    expect(earnedCertificates(academy(), did({ enter: 2, keys: 4 }))).toEqual([finished]);
    expect(earnedCertificates(academy(), did({ enter: 2 }, { path: 4 }))).toEqual([finished]); // an article was added since
    expect(earnedCertificates(academy(), did({ enter: 2 }))).toEqual([]);
    expect(earnedCertificates(academy({ paths: [path({ certificate: false })] }), did({ enter: 2, keys: 4 }))).toEqual([]);
    expect(earnedCertificates(academy({ articles: new Map() }), did({}, { path: 4 }))).toEqual([]); // there is nothing to read in it now
  });

  it.each([
    ['the exam it ends with was the last thing they did', did({ enter: 2, keys: 4 }, {}, { path: [7, 3] }), 7],
    ['an article was', did({ enter: 2, keys: 9 }, {}, { path: [7, 3] }), 9],
    ['they had finished it before it asked for one', did({ enter: 2, keys: 4 }, { path: 4 }, { path: [7, 3] }), 7],
  ])('say the exam of a path they passed, from the day it was all done: %s', (_, progress, date) => {
    expect(earnedCertificates(academy(endsWithExam), progress)).toMatchObject([{ kind: 'PATH', examNumber: 3, earnedAt: day(date) }]);
  });

  it('wait for the exam of the path', () => {
    expect(earnedCertificates(academy(endsWithExam), did({ enter: 2, keys: 4 }))).toEqual([]);
    expect(earnedCertificates(academy(endsWithExam), did({ enter: 2, keys: 4 }, { path: 4 }))).toMatchObject([{ examNumber: null, earnedAt: day(4) }]); // finished before it asked for one
  });

  it('are of the academies that have a name, each with its own', () => {
    const both = academy({
      names: new Map([['help', 'Academia'], ['billing', 'Escuela']]),
      articles: new Map([['help', [article('enter'), article('keys')]], ['billing', [article('pay')]], ['unnamed', [article('see')]]]),
      certifying: new Set(['enter', 'pay', 'see']),
      paths: [path({ productId: 'unnamed', articleIds: ['see'] })],
    });
    const everything = did({ enter: 1, pay: 1, see: 1 }, { path: 1 }, { enter: [1, 1], pay: [1, 1], see: [1, 1] });
    expect(earnedCertificates(both, everything).map(({ subjectId, academyName }) => [subjectId, academyName])).toEqual([['enter', 'Academia'], ['pay', 'Escuela']]);
  });
});
