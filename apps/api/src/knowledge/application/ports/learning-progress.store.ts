import type { LearningProgress } from '../../domain/learning-progress.js';

export interface CompletedArticle {
  /** Names what the product keeps of the person, when this is the first thing. */
  readonly id: string;
  readonly contactId: string;
  readonly productId: string;
  readonly articleId: string;
  /** Which publication of it they read. */
  readonly number: number;
  readonly at: Date;
}

export interface PathToFinish {
  readonly productId: string;
  readonly pathId: string;
  /** All that has to be completed. With none, nobody finishes it. */
  readonly articleIds: readonly string[];
  readonly at: Date;
  /** Only for this person; for everybody when it is absent. */
  readonly contactId?: string | undefined;
}

/** An article or a path, of a product. */
export interface Completable {
  readonly kind: 'ARTICLE' | 'PATH';
  readonly id: string;
  readonly productId: string;
}

/** Somebody who completed an article or finished a path. */
export interface Completer {
  readonly contactId: string;
  readonly completedAt: Date;
}

/**
 * What each person completed in the academy (ADR-0170 §5, §10), in the organization of the context. It is personal data that is erased when somebody asks for it, so completing something is no
 * event: the outbox and the audit trail are never purged. Said again, a write changes nothing, and two at once leave what one would.
 */
export interface LearningProgressStore {
  /** What the person completed in these products, all together. */
  of(contactId: string, productIds: readonly string[]): Promise<LearningProgress>;
  /** Each article once. A publication newer than the one they had completed takes its place, and its day; the same one or an older one changes nothing. */
  complete(article: CompletedArticle): Promise<void>;
  /** Whoever completed all of these articles, and had not finished the path, finished it for good. */
  finish(path: PathToFinish): Promise<void>;
  /** Who completed it, the last one first, from the one after `after`. `total` counts them all. */
  completersOf(what: Completable, page: { readonly limit: number; readonly after?: Completer | undefined }): Promise<{ readonly total: number; readonly completers: readonly Completer[] }>;
  /** How many people finished each path of the product; a path nobody finished is not named. */
  finishersByPath(productId: string): Promise<ReadonlyMap<string, number>>;
  /** How many articles the person completed in each of these products; a product where they completed none is not named. */
  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** Erases what the product keeps of the person, and says whether there was anything. Joins the unit of work it is called in. */
  erase(contactId: string, productId: string): Promise<boolean>;
}
