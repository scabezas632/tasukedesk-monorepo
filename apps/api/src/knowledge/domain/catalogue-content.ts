import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ARTICLE_LANGUAGES } from './article.js';
import type { ArticleLanguage } from './article.js';
import { parseLine } from './text-line.js';

/** What a course and a path of courses read the same way (ADR-0170 §5, ADR-0177 §3). Each says its own refusal: the field and a fixed reason, never what was written. */
export type Refuse<F, E> = (field: F, reason: 'REQUIRED' | 'TOO_LONG' | 'INVALID') => Result<never, E>;

/** What a course and a path say in a language. */
export interface TranslatedWords {
  readonly language: ArticleLanguage;
  readonly title: string;
  readonly description: string;
}

/** The ids once each, in order, and no more than `max`. */
export function parseIds<F, E>(raw: readonly string[], max: number, field: F, refuse: Refuse<F, E>): Result<string[], E> {
  const ids: string[] = [];
  for (const value of raw) {
    const id = canonicalUuid(value);
    if (id === undefined) return refuse(field, 'INVALID');
    if (!ids.includes(id)) ids.push(id);
  }
  return ids.length > max ? refuse(field, 'TOO_LONG') : Ok(ids);
}

/** The words of each language other than the original, each within its bound. One that says nothing is none. */
export function parseTranslations<K extends string, F, E>(
  raw: readonly NoInfer<{ readonly language: ArticleLanguage } & Readonly<Record<K, string>>>[],
  original: ArticleLanguage,
  bounds: Readonly<Record<K, number>>,
  field: F,
  refuse: Refuse<F, E>,
): Result<({ language: ArticleLanguage } & Record<K, string>)[], E> {
  const translations: ({ language: ArticleLanguage } & Record<K, string>)[] = [];
  for (const translation of raw) {
    const { language } = translation;
    if (!ARTICLE_LANGUAGES.includes(language) || language === original || translations.some((other) => other.language === language)) return refuse(field, 'INVALID');
    const words = {} as Record<K, string>;
    for (const key of Object.keys(bounds) as K[]) {
      const word = parseLine(translation[key], bounds[key]);
      if (word.isErr()) return refuse(field, word.unwrapErr());
      words[key] = word.unwrap();
    }
    if (Object.values(words).some((word) => word !== '')) translations.push({ language, ...words });
  }
  return Ok(translations);
}

/** A title: the one thing each needs. */
export function parseTitle<F, E>(raw: string, max: number, field: F, refuse: Refuse<F, E>): Result<string, E> {
  const title = parseLine(raw, max);
  if (title.isErr()) return refuse(field, title.unwrapErr());
  const text = title.unwrap();
  return text === '' ? refuse(field, 'REQUIRED') : Ok(text);
}

export const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => b[i] === id);
export const sameWords = (a: TranslatedWords, b: TranslatedWords): boolean => a.language === b.language && a.title === b.title && a.description === b.description;
/** The order of the translations says nothing. */
export const sameSet = <T>(a: readonly T[], b: readonly T[], same: (one: T, other: T) => boolean): boolean => a.length === b.length && a.every((one) => b.some((other) => same(one, other)));
