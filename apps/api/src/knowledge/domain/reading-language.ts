import type { SuggestableArticle, SuggestableTranslation } from './article.repository.js';
import type { ArticleLanguage } from './article.js';
import type { LearningPathContent, PathTranslation } from './learning-path.js';

/** What an article says of itself in a language, and which publication that is. */
export type PublishedHead = Pick<SuggestableTranslation, 'language' | 'number' | 'title' | 'summary'>;

/** The article in each language it is published in, the original first. */
export const publishedTextsOf = ({ language, number, title, summary, translations }: PublishedHead & Pick<SuggestableArticle, 'translations'>): readonly PublishedHead[] => [
  { language, number, title, summary },
  ...translations,
];

/**
 * ADR-0172 §2: the article as whoever reads in this language is told of it: in it while it is published so, else in the original, whose `language` is the mark they see. It is the last thing
 * done to an article, which no longer says from then on which language was the original.
 */
export function readIn(article: SuggestableArticle, language: ArticleLanguage | undefined): SuggestableArticle {
  const translation = article.translations.find((one) => one.language === language);
  return translation === undefined ? article : { ...article, language: translation.language, title: translation.title, summary: translation.summary };
}

type PathWords = Pick<LearningPathContent, 'language' | 'title' | 'description' | 'translations'>;
const isSaid = ({ title, description }: PathTranslation): boolean => title !== '' && description !== '';

/** The languages the customers are told of a path in, the original first. */
export const languagesOfPath = ({ language, translations }: PathWords): readonly ArticleLanguage[] => [language, ...translations.filter(isSaid).map((translation) => translation.language)];

/** The same of a path, whose title and description are there in that language or not at all (ADR-0172 §5). */
export function readPathIn<T extends PathWords>(path: T, language: ArticleLanguage | undefined): T {
  const translation = path.translations.find((one) => one.language === language && isSaid(one));
  return translation === undefined ? path : { ...path, ...translation };
}
