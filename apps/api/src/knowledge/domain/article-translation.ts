import { sameScreen } from './article-screen.js';
import type { ArticleContent, ArticleDraft, ArticleLanguage, PublishedArticle } from './article.js';

/** What an author writes in another language: the topics, and all the rest, are the article's (ADR-0172 §1). Never in an event, a log or the audit trail. */
export type TranslationContent = Pick<ArticleContent, 'title' | 'summary' | 'text' | 'captionsId' | 'audioId' | 'screen'>;

/** What is asked to be saved of it. Without saying anything of the subtitles, of the sound or of the screen, they stay as they were. */
export type TranslationDraft = Pick<ArticleDraft, 'title' | 'summary' | 'text' | 'captionsId' | 'screen'> & { readonly audioId?: string | null | undefined };

/** A translation as the customers read it. `number` counts the publications of the article, whatever their language. */
export interface PublishedTranslation {
  readonly number: number;
  readonly content: TranslationContent;
  readonly publishedAt: Date;
  readonly publishedBy: string | null;
}

/** ADR-0172 §1, §4: the article in another language, with a draft and a publication of its own. One of the two is always there. */
export interface ArticleTranslation {
  readonly language: ArticleLanguage;
  readonly draft: TranslationContent | null;
  /** Only while the original is published too. */
  readonly published: PublishedTranslation | null;
  /** Which publication of the original it says, as whoever published it, or said it was still up to date, had it in front; 0 for none. */
  readonly basedOn: number;
  /** ADR-0172 §5: its last publication with a change that matters to who had completed the article in this language, 0 for none. */
  readonly mattersSince: number;
  /** The version of the article that its last change made: who writes in one language is not stopped by a change in another. */
  readonly changedIn: number;
}

/** «Por actualizar» (ADR-0172 §4): the customers read it, and the original was published again since the publication it says. */
export const isOutdated = ({ published }: { readonly published: Pick<PublishedArticle, 'number'> | null }, translation: { readonly published: unknown; readonly basedOn: number }): boolean =>
  published !== null && translation.published !== null && translation.basedOn < published.number;

export const copyTranslation = (translation: ArticleTranslation): ArticleTranslation => ({
  ...translation,
  draft: translation.draft === null ? null : { ...translation.draft },
  published: translation.published === null ? null : { ...translation.published, content: { ...translation.published.content } },
});

export const sameTranslation = (a: TranslationContent, b: TranslationContent): boolean => a.title === b.title && a.summary === b.summary && a.text === b.text && a.captionsId === b.captionsId && a.audioId === b.audioId && sameScreen(a.screen, b.screen);
