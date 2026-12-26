import { afterEach, describe, expect, it, vi } from 'vitest';
import { articleLanguageKey, chooseArticleLanguage, followArticleLanguage, readingLanguageOf } from '../reading-language.js';

const browser = (first: string) => vi.spyOn(navigator, 'languages', 'get').mockReturnValue([first, 'es']);

/** ADR-0172 §2: the choice of the customer, else the product's `lang`, else the browser. */
describe('the language a customer reads articles in', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('keeps the choice per product or group, apart from each other', () => {
    expect(articleLanguageKey('prod-1', undefined)).toBe('tasuke.widget.article-language:prod-1');
    expect(articleLanguageKey(undefined, ' prod-1 ')).toBe('tasuke.widget.article-language:group:prod-1');
    expect(articleLanguageKey('a', 'b')).toBeUndefined();
    expect(articleLanguageKey('', undefined)).toBeUndefined();
  });

  it('is the lang of the product, and the browser first language only without one', () => {
    browser('en-GB');
    expect(readingLanguageOf(undefined, 'es-CL')).toBe('es');
    expect(readingLanguageOf(undefined, 'pt')).toBe('es');
    expect(readingLanguageOf(undefined, undefined)).toBe('en');
    expect(readingLanguageOf(undefined, '  ')).toBe('en');
    browser('es-CL');
    expect(readingLanguageOf(undefined, undefined)).toBe('es');
    expect(readingLanguageOf(undefined, 'en-US')).toBe('en');
  });

  it('is what the customer chose, over both, for that product only', () => {
    const [mine, theirs] = [articleLanguageKey('prod-1', undefined), articleLanguageKey('prod-2', undefined)];
    chooseArticleLanguage(mine, 'en');
    expect(readingLanguageOf(mine, 'es')).toBe('en');
    expect(readingLanguageOf(theirs, 'es')).toBe('es');
    expect(localStorage.getItem('tasuke.widget.article-language:prod-1')).toBe('en');
  });

  it('ignores a kept value that is no language', () => {
    localStorage.setItem('tasuke.widget.article-language:prod-1', 'fr');
    expect(readingLanguageOf('tasuke.widget.article-language:prod-1', 'en')).toBe('en');
  });

  it('lasts for the life of the page where storage fails', () => {
    const failing = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: failing, setItem: failing });
    const key = articleLanguageKey('prod-blocked', undefined);
    chooseArticleLanguage(key, 'en');
    expect(readingLanguageOf(key, 'es')).toBe('en');
  });

  it('tells whoever follows it, until they stop', () => {
    const heard = vi.fn();
    const stop = followArticleLanguage(heard);
    chooseArticleLanguage(articleLanguageKey('prod-1', undefined), 'en');
    stop();
    chooseArticleLanguage(articleLanguageKey('prod-1', undefined), 'es');
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
