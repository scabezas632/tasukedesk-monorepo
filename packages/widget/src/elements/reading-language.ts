// The language a customer reads articles in (ADR-0172 §2): what they chose in the selector, kept in the browser per product or group, else the product's `lang`,
// else the browser's first language. It never changes the language of the interface.
import { articleLanguageOf } from '@tasuke/sdk';
import type { ArticleLanguage } from '@tasuke/sdk';
import { browserLanguage } from '../i18n/translate.js';
import { keptKey } from './kept-key.js';

/** Those that could not be written to storage: they last as long as the page. */
const unkept = new Map<string, ArticleLanguage>();
const followers = new Set<() => void>();

export const articleLanguageKey = (productKey: string | undefined, groupKey: string | undefined): string | undefined =>
  keptKey('tasuke.widget.article-language:', productKey, groupKey);

function chosen(key: string): ArticleLanguage | undefined {
  const page = unkept.get(key);
  if (page !== undefined) return page;
  try {
    const kept = globalThis.localStorage?.getItem(key);
    return kept === 'es' || kept === 'en' ? kept : undefined;
  } catch {
    return undefined;
  }
}

export const readingLanguageOf = (key: string | undefined, lang: string | undefined): ArticleLanguage =>
  (key === undefined ? undefined : chosen(key)) ?? articleLanguageOf(lang?.trim() || browserLanguage());

/** Keeps the choice and tells every element of the page that reads articles. */
export function chooseArticleLanguage(key: string | undefined, language: ArticleLanguage): void {
  if (key !== undefined) {
    try {
      globalThis.localStorage.setItem(key, language);
      unkept.delete(key);
    } catch {
      unkept.set(key, language);
    }
  }
  for (const follower of followers) follower();
}

export function followArticleLanguage(follower: () => void): () => void {
  followers.add(follower);
  return () => void followers.delete(follower);
}
