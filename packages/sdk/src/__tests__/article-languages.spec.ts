import { describe, expect, it } from 'vitest';
import { ARTICLE_LANGUAGES, articleLanguageOf } from '../article-languages.js';
import { CustomerArticleLanguage } from '../generated/models.js';

/** ADR-0172 §2, §3: what the widget and the panel both draw a language with. */
describe('the languages of an article', () => {
  it('are those of the API, each with its name in itself and a flag that needs no emoji', () => {
    expect(ARTICLE_LANGUAGES.map(({ language, name }) => [language, name])).toEqual([['es', 'Español'], ['en', 'English']]);
    expect(ARTICLE_LANGUAGES.map(({ language }) => language)).toEqual(Object.values(CustomerArticleLanguage));
    for (const { flag } of ARTICLE_LANGUAGES) {
      expect(flag.length).toBeGreaterThan(1);
      for (const { x, y, width, height, fill } of flag) {
        expect(x >= 0 && y >= 0 && x + width <= 20 && y + height <= 14).toBe(true);
        expect(fill).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it('are the first one of a page or of a browser, and Spanish for any other', () => {
    for (const tag of ['en', 'EN', 'en-US', 'en-gb']) expect(articleLanguageOf(tag)).toBe('en');
    for (const tag of ['es', 'es-CL', 'pt-BR', 'english', '', null, undefined]) expect(articleLanguageOf(tag)).toBe('es');
  });
});
