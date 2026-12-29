import type { DomainContext } from '../../shared/kernel/domain-context.js';

/** What an article names by its id and is kept apart from it: the images and the video (ADR-0170 §1), and the subtitles of that video, which have no bytes but their row (ADR-0179 §5). */
export const ARTICLE_FILE_KINDS = ['image', 'video', 'captions'] as const;
export type ArticleFileKind = (typeof ARTICLE_FILE_KINDS)[number];

/** A file of ONE product, which its articles name by id. Its bytes, which never change, are in the store of its kind under the same id. */
export interface ArticleFile {
  readonly id: string;
  readonly productId: string;
  readonly createdAt: Date;
  readonly createdBy: string | null;
  /** The last time an article was known to name it, or its upload: a file nobody names is kept for a while from here. */
  readonly usedAt: Date;
  /** Set once it is being deleted: no article takes it from then on. */
  readonly removedAt: Date | null;
}

export const newArticleFile = (productId: string, ctx: DomainContext): ArticleFile => ({
  id: ctx.nextId(),
  productId,
  createdAt: ctx.now,
  createdBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null,
  usedAt: ctx.now,
  removedAt: null,
});
