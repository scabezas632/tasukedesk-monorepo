import type { SuggestableArticle, SuggestableTranslation } from './article.repository.js';
import type { ArticleLanguage } from './article.js';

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
