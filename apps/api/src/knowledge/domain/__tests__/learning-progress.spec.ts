import { describe, expect, it } from 'vitest';
import type { SuggestableArticle } from '../article.repository.js';
import { completionOf, NO_PROGRESS, takesThePlace, walkOf } from '../learning-progress.js';
import type { LearningProgress } from '../learning-progress.js';

const day = (date: number): Date => new Date(Date.UTC(2027, 0, date));
const article = (id: string, mattersSince = 0): SuggestableArticle => ({ id, number: 5, mattersSince, title: id, summary: 's', topicIds: [], language: 'es', video: null, publishedAt: day(1), reviewOn: '2027-07-01', translations: [] });
const readable = (...ids: readonly string[]): ReadonlyMap<string, SuggestableArticle> => new Map(ids.map((id) => [id, article(id)]));
/** What a person completed, each article on the day given, the courses they finished and the exams they passed. */
const progress = (articles: Readonly<Record<string, number>>, courses: Readonly<Record<string, number>> = {}, exams: Readonly<Record<string, number>> = {}): LearningProgress => ({
  articles: new Map(Object.entries(articles).map(([id, date]) => [id, { number: 5, completedAt: day(date) }])),
  courses: new Map(Object.entries(courses).map(([id, date]) => [id, day(date)])),
  learningPaths: new Map(),
  exams: new Map(Object.entries(exams).map(([id, date]) => [id, { number: 1, passedAt: day(date) }])),
});
const COURSE = { id: 'course', articleIds: ['enter', 'keys', 'invite'] };

/** ADR-0170 §5. */
describe('the progress of a person', () => {
  describe('in an article', () => {
    it('is the day they completed it, or nothing', () => {
      expect(completionOf(article('enter'), progress({ enter: 3 }))).toEqual({ completedAt: day(3), updated: false });
      expect(completionOf(article('keys'), progress({ enter: 3 }))).toBeNull();
      expect(completionOf(article('enter'), NO_PROGRESS)).toBeNull();
    });

    it.each([
      ['with a change that matters', 6, true],
      ['with one they had already read', 5, false],
      ['with none that matters', 0, false],
    ])('stays when it is published again %s, and says so only when it matters to them', (_name, mattersSince, updated) => {
      expect(completionOf(article('enter', mattersSince), progress({ enter: 3 }))).toEqual({ completedAt: day(3), updated });
    });

    describe('in several languages (ADR-0172 §5)', () => {
      const both = (mattersSince: number, inEnglish: number): SuggestableArticle => ({ ...article('enter', mattersSince), translations: [{ language: 'en', number: 7, mattersSince: inEnglish, title: 'Enter', summary: 's' }] });
      const completedIn = (number: number, language?: 'es' | 'en'): LearningProgress => ({ ...NO_PROGRESS, articles: new Map([['enter', { number, completedAt: day(3), language }]]) });
      const updated = (of: SuggestableArticle, did: LearningProgress) => completionOf(of, did)?.updated;

      it('is completed in all of them, and changes only by what changed in the one they read', () => {
        expect(updated(both(6, 0), completedIn(5, 'es'))).toBe(true);
        expect(updated(both(6, 0), completedIn(5, 'en'))).toBe(false);
        expect(updated(both(0, 7), completedIn(5, 'en'))).toBe(true);
        expect(updated(both(0, 7), completedIn(5, 'es'))).toBe(false);
        expect(updated(both(6, 0), completedIn(5))).toBe(true); // completed before there were languages: it was the original one
      });

      it('goes by the original once the one they read is not there any more', () => {
        expect(updated(article('enter', 6), completedIn(5, 'en'))).toBe(true);
        expect(updated(article('enter', 4), completedIn(5, 'en'))).toBe(false);
      });

      it.each([
        ['a newer publication', both(0, 0), { number: 6, language: 'en' }, { number: 5, language: 'es' }, true],
        ['the same one', both(0, 0), { number: 5, language: 'es' }, { number: 5, language: 'es' }, false],
        ['an older one of another language, when what they read changed', both(6, 0), { number: 4, language: 'en' }, { number: 5, language: 'es' }, true],
        ['an older one of another language that changed too', both(6, 6), { number: 4, language: 'en' }, { number: 5, language: 'es' }, false],
        ['an older one of another language, when nothing they read changed', both(0, 0), { number: 4, language: 'en' }, { number: 5, language: 'es' }, false],
        ['an older one of the same language', both(6, 0), { number: 4, language: 'es' }, { number: 5, language: undefined }, false],
      ] as const)('completing %s: takes the place of what they had, or not', (_name, of, next, had, expected) => {
        expect(takesThePlace(of, next, { ...had, completedAt: day(3) })).toBe(expected);
      });
    });
  });

  describe('along a course', () => {
    it('is what they completed of it, wherever they did, in its order', () => {
      const walk = walkOf(COURSE, readable('invite', 'keys', 'enter'), progress({ keys: 3, other: 4 }));
      expect([walk?.articles.map(({ id }) => id), walk?.completedCount, walk?.finishedAt]).toEqual([['enter', 'keys', 'invite'], 1, null]);
    });

    it('leaves out what no customer reads now', () => {
      const walk = walkOf(COURSE, readable('enter', 'invite'), progress({ keys: 3, enter: 2 }));
      expect([walk?.articles.map(({ id }) => id), walk?.completedCount, walk?.finishedAt]).toEqual([['enter', 'invite'], 1, null]);
    });

    it('is no course at all while there is nothing to read in it', () => {
      expect(walkOf(COURSE, readable('other'), NO_PROGRESS)).toBeNull();
    });

    it('ends with the last thing left to read, whichever it was', () => {
      expect(walkOf(COURSE, readable('enter', 'keys', 'invite'), progress({ invite: 1, enter: 9, keys: 4 }))?.finishedAt).toEqual(day(9));
      expect(walkOf(COURSE, readable('enter', 'keys'), progress({ enter: 2, keys: 4 }))?.finishedAt).toEqual(day(4));
    });

    it('ends with its exam, when it asks for one, whatever they did first', () => {
      const both = readable('enter', 'keys');
      const ends = (did: LearningProgress) => walkOf({ ...COURSE, asksForExam: true }, both, did)?.finishedAt;
      expect(ends(progress({ enter: 2, keys: 4 }))).toBeNull();
      expect(ends(progress({ enter: 2 }, {}, { course: 3 }))).toBeNull();
      expect(ends(progress({ enter: 2, keys: 4 }, {}, { course: 7 }))).toEqual(day(7));
      expect(ends(progress({ enter: 2, keys: 9 }, {}, { course: 7 }))).toEqual(day(9));
      expect(ends(progress({ enter: 2, keys: 4 }, { course: 4 }))).toEqual(day(4)); // they finished it before it asked for one
      expect(walkOf(COURSE, both, progress({ enter: 2, keys: 4 }, {}, { course: 7 }))?.finishedAt).toEqual(day(4)); // it does not ask for it any more
    });

    it('stays finished when an article is added to it, which only who had not finished sees', () => {
      const added = readable('enter', 'keys', 'invite');
      const finished = walkOf(COURSE, added, progress({ enter: 1, keys: 2 }, { course: 2 }));
      expect([finished?.articles.map(({ id }) => id), finished?.completedCount, finished?.finishedAt]).toEqual([['enter', 'keys'], 2, day(2)]);
      const halfway = walkOf(COURSE, added, progress({ enter: 1, keys: 2 }));
      expect([halfway?.articles.length, halfway?.completedCount, halfway?.finishedAt]).toEqual([3, 2, null]);
    });

    it('stays finished, and shows what is there now, when nothing is left of what they read', () => {
      const walk = walkOf(COURSE, readable('invite'), progress({ enter: 1, keys: 2 }, { course: 2 }));
      expect([walk?.articles.map(({ id }) => id), walk?.completedCount, walk?.finishedAt]).toEqual([['invite'], 0, day(2)]);
    });
  });
});
