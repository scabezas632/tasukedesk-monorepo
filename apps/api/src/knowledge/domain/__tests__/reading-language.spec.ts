import { describe, expect, it } from 'vitest';
import type { SuggestableArticle } from '../article.repository.js';
import { publishedTextsOf, readIn, readCourseIn } from '../reading-language.js';

const NOW = new Date('2026-12-24T12:00:00.000Z');
const article = (overrides: Partial<SuggestableArticle> = {}): SuggestableArticle => ({
  id: 'a', number: 1, mattersSince: 0, title: 'Entrar', summary: 'Los pasos', topicIds: ['t'], language: 'es', video: { id: 'v', coverId: null }, reviewOn: '2027-06-24', publishedAt: NOW,
  translations: [{ language: 'en', number: 2, mattersSince: 2, title: 'Sign in', summary: 'The steps' }],
  ...overrides,
});

/** ADR-0172 §2: in which language a customer reads an article. */
describe('the language an article is read in', () => {
  it('is the one of the customer while it is published in it, and keeps all the rest', () => {
    expect(readIn(article(), 'en')).toEqual({ ...article(), title: 'Sign in', summary: 'The steps', language: 'en' });
  });

  it('is the original one, with its mark, when it is not, or when nobody said any', () => {
    expect(readIn(article({ translations: [] }), 'en')).toEqual(article({ translations: [] }));
    expect(readIn(article(), 'es')).toEqual(article());
    expect(readIn(article(), undefined)).toEqual(article());
  });

  it('may be any of those it is published in, the original first', () => {
    expect(publishedTextsOf(article())).toEqual([
      { language: 'es', number: 1, title: 'Entrar', summary: 'Los pasos' },
      { language: 'en', number: 2, mattersSince: 2, title: 'Sign in', summary: 'The steps' },
    ]);
  });

  /** ADR-0172 §5. */
  it('is the same for a course, once its title and its description are both there', () => {
    const english = { language: 'en', title: 'First steps', description: 'To begin' } as const;
    const course = { id: 'p', language: 'es', title: 'Primeros pasos', description: 'Para empezar', translations: [english] } as const;
    expect(readCourseIn(course, 'en')).toEqual({ ...course, ...english });
    expect([readCourseIn(course, 'es'), readCourseIn(course, undefined)]).toEqual([course, course]);
    for (const half of [{ ...english, title: '' }, { ...english, description: '' }]) expect(readCourseIn({ ...course, translations: [half] }, 'en')).toMatchObject({ language: 'es', title: 'Primeros pasos' });
  });
});
