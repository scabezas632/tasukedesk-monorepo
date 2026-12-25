import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import { LearningPathNotFoundError } from '../domain/learning-path.errors.js';
import type { LearningPathRepository, PublishedPath } from '../domain/learning-path.repository.js';
import { completionOf, NO_PROGRESS, walkOf } from '../domain/learning-progress.js';
import type { CompletionState, LearningProgress, PathWalk } from '../domain/learning-progress.js';
import { byTitle } from '../domain/topic-shelves.js';
import { offerOf, readableBy } from './customer-articles.js';
import type { OfferedArticle } from './customer-articles.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeReaderDirectory } from './ports/knowledge-reader.directory.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

/** What the customer did in these products. */
export const progressOf = (progress: Pick<LearningProgressStore, 'of'>, actor: ActorRef, productIds: readonly string[]): Promise<LearningProgress> =>
  actor.type === 'CONTACT' ? progress.of(actor.contactId, productIds) : Promise.resolve(NO_PROGRESS);

/** An article as the academy offers it: with whether the customer completed it. */
export interface AcademyArticle extends OfferedArticle {
  readonly completion: CompletionState | null;
}
export const inAcademy = (progress: LearningProgress) => (article: SuggestableArticle): AcademyArticle => ({ ...offerOf(article), completion: completionOf(article, progress) });

/** A path before opening it. */
export interface OfferedPath extends Omit<PathWalk, 'articles'> {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly articleCount: number;
}

/** What the customer is in the middle of goes first, and what they finished last. */
const stageOf = ({ completedCount, finishedAt }: OfferedPath): number => (finishedAt !== null ? 2 : completedCount > 0 ? 0 : 1);

/** ADR-0170 §5: the paths with something to read, by how far the customer is and then by title. */
export function offeredPaths(paths: readonly PublishedPath[], articles: readonly SuggestableArticle[], progress: LearningProgress): readonly OfferedPath[] {
  const readable = new Map(articles.map((article) => [article.id, article]));
  return paths
    .flatMap((path): OfferedPath[] => {
      const walk = walkOf(path, readable, progress);
      return walk === null ? [] : [{ id: path.id, title: path.title, description: path.description, articleCount: walk.articles.length, completedCount: walk.completedCount, finishedAt: walk.finishedAt }];
    })
    .sort((a, b) => stageOf(a) - stageOf(b) || byTitle(a, b));
}

export interface CustomerPathsDeps {
  readonly articles: Pick<ArticleRepository, 'findById' | 'listPublished'>;
  readonly paths: Pick<LearningPathRepository, 'findById' | 'listPublished'>;
  readonly progress: Pick<LearningProgressStore, 'of' | 'complete' | 'finish'>;
  readonly customers: Pick<KnowledgeCustomerSource, 'reads'>;
}

export interface CustomerPathView extends Omit<OfferedPath, 'articleCount'> {
  /** In the order of the path, which guides and does not block. */
  readonly articles: readonly AcademyArticle[];
}

/** ADR-0170 §5: a path the customer opens, while it is published in a product they read and has something to read. Any other case is the same not found. */
export class GetCustomerPath {
  constructor(private readonly deps: Omit<CustomerPathsDeps, 'progress'> & { readonly progress: Pick<LearningProgressStore, 'of'> }) {}

  async execute({ actor, pathId }: { readonly actor: ActorRef; readonly pathId: string }): Promise<Result<CustomerPathView, LearningPathNotFoundError>> {
    const found = await this.deps.paths.findById(pathId);
    if (found.isNone()) return Err(new LearningPathNotFoundError());
    const path = found.unwrap();
    if (!path.isPublished || !(await this.deps.customers.reads(actor, path.productId))) return Err(new LearningPathNotFoundError());
    const [articles, progress] = await Promise.all([this.deps.articles.listPublished(path.productId), progressOf(this.deps.progress, actor, [path.productId])]);
    const walk = walkOf(path, new Map(articles.map((article) => [article.id, article])), progress);
    if (walk === null) return Err(new LearningPathNotFoundError());
    const { id, content: { title, description } } = path.toSnapshot();
    return Ok({ id, title, description, completedCount: walk.completedCount, finishedAt: walk.finishedAt, articles: walk.articles.map(inAcademy(progress)) });
  }
}

/** Whoever completed all that the customers read now of these paths finished them: only this person, or everybody. */
async function finishPaths({ articles, progress }: Pick<CustomerPathsDeps, 'articles' | 'progress'>, paths: readonly PublishedPath[], { productId, ...rest }: { readonly productId: string; readonly at: Date; readonly contactId?: string }): Promise<void> {
  if (paths.length === 0) return;
  const readable = new Set((await articles.listPublished(productId)).map(({ id }) => id));
  await Promise.all(paths.map((path) => progress.finish({ productId, pathId: path.id, articleIds: path.articleIds.filter((id) => readable.has(id)), ...rest })));
}

export interface CompleteArticleCommand {
  readonly actor: ActorRef;
  readonly articleId: string;
  /** Which publication of it they had open. */
  readonly number: number;
}

/**
 * ADR-0170 §5: the customer completed an article, once for every path that has it, and finishes the ones where nothing is left. What they could not read is the same not found as reading it.
 * The product knows them before anything is kept of them (§10). Said again it is the same, and it settles what a first time that stopped halfway left undone.
 */
export class CompleteArticle {
  constructor(private readonly deps: CustomerPathsDeps & { readonly readers: KnowledgeReaderDirectory; readonly clock: Clock; readonly ids: IdGenerator }) {}

  async execute({ actor, articleId, number }: CompleteArticleCommand): Promise<Result<CompletionState, ArticleNotFoundError>> {
    const found = await readableBy(this.deps, actor, articleId);
    const article = found.isSome() ? found.unwrap().toSnapshot() : undefined;
    if (actor.type !== 'CONTACT' || article === undefined || article.published === null) return Err(new ArticleNotFoundError());
    const [{ id, productId }, { contactId }, at] = [article, actor, this.deps.clock.now()];
    await this.deps.readers.markKnownIn(contactId, productId);
    await this.deps.progress.complete({ id: this.deps.ids.next(), contactId, productId, articleId: id, number: Math.min(number, article.published.number), at });
    const paths = (await this.deps.paths.listPublished([productId])).filter(({ articleIds }) => articleIds.includes(id));
    await finishPaths(this.deps, paths, { productId, contactId, at });
    return Ok(completionOf(article, await this.deps.progress.of(contactId, [productId])) ?? { completedAt: at, updated: false });
  }
}

export interface ChangedPath {
  readonly productId: string;
  /** The path that changed, or the article that is no longer read. */
  readonly pathId?: string | undefined;
  readonly articleId?: string | undefined;
  /** When it happened: the day whoever had completed all that is left finished it. */
  readonly at: Date;
}

/**
 * ADR-0170 §5: a path lost an article, because an editor took it out or it was archived. Whoever had completed all the others finished it, and what is added later is not asked of them. It
 * reads the path as it is now, so said late or again it leaves the same.
 */
export class SettleLearningPaths {
  constructor(private readonly deps: Pick<CustomerPathsDeps, 'articles' | 'paths' | 'progress'>) {}

  async execute({ productId, pathId, articleId, at }: ChangedPath): Promise<void> {
    const paths = (await this.deps.paths.listPublished([productId])).filter(({ id, articleIds }) => id === pathId || (articleId !== undefined && articleIds.includes(articleId)));
    await finishPaths(this.deps, paths, { productId, at });
  }
}
