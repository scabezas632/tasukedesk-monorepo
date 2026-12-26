import type { CustomerArticleLanguage } from './generated/models.js';

/** A language an article may be written in (ADR-0172 §1). */
export type ArticleLanguage = CustomerArticleLanguage;

/** A rectangle of a flag, on a grid of 20 × 14. */
export interface FlagShape {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fill: string;
}

export interface ArticleLanguageLook {
  readonly language: ArticleLanguage;
  /** In itself: «English» is read by who looks for English. Not a text to translate. */
  readonly name: string;
  /** Drawn, because Windows shows the emoji of a flag as two letters. A flag is of a country and not of a language, so it never goes without the name. */
  readonly flag: readonly FlagShape[];
}

const band = (y: number, height: number, fill: string): FlagShape => ({ x: 0, y, width: 20, height, fill });

const SPAIN: readonly FlagShape[] = [band(0, 14, '#c60b1e'), band(3.5, 7, '#ffc400')];

/** Seven stripes and nine stars: at the size of a letter more of either is a blur. */
const UNITED_STATES: readonly FlagShape[] = [
  band(0, 14, '#ffffff'),
  ...[0, 4, 8, 12].map((y) => band(y, 2, '#b22234')),
  { x: 0, y: 0, width: 9, height: 8, fill: '#3c3b6e' },
  ...[1.25, 3.5, 5.75].flatMap((y) => [1.25, 4, 6.75].map((x) => ({ x, y, width: 1, height: 1, fill: '#ffffff' }))),
];

/** Each language with its name and its flag, in the order they are offered in. */
export const ARTICLE_LANGUAGES: readonly ArticleLanguageLook[] = [
  { language: 'es', name: 'Español', flag: SPAIN },
  { language: 'en', name: 'English', flag: UNITED_STATES },
];

/** The language of a `lang` attribute or of a browser: English when it says so, Spanish otherwise. */
export const articleLanguageOf = (tag: string | null | undefined): ArticleLanguage => (/^en(?:-|$)/i.test(tag ?? '') ? 'en' : 'es');
