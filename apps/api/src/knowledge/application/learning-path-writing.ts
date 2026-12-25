import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import { InvalidLearningPathError, LearningPathLimitReachedError, LearningPathNotFoundError } from '../domain/learning-path.errors.js';
import type { LearningPathArchivedError, LearningPathNotArchivedError } from '../domain/learning-path.errors.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { LearningPath, MAX_PATHS } from '../domain/learning-path.js';
import type { LearningPathContent } from '../domain/learning-path.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';

export interface LearningPathWritingDeps {
  readonly paths: LearningPathRepository;
  readonly articles: Pick<ArticleRepository, 'listByProduct'>;
  /** Whether the product exists in the organization: a role naming a product is not proof of it. */
  readonly products: KnowledgeProductDirectory;
  readonly policy: KnowledgeAccessPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface CreateLearningPathCommand {
  readonly actor: ActorRef;
  /** The caller's text. */
  readonly productId: string;
  readonly content: LearningPathContent;
  readonly correlationId?: string | undefined;
}

export interface LearningPathCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly pathId: string;
  /** The version the caller read. The path changed since: 409, and nothing is written over what somebody else did. */
  readonly expectedVersion: number;
  readonly correlationId?: string | undefined;
}

export interface ChangeLearningPathCommand extends LearningPathCommand {
  readonly content: LearningPathContent;
}

/** The version the path is left with: what the next change of the same caller names. */
export interface LearningPathSaved {
  readonly version: number;
}

export type CreateLearningPathError = ArticleNotAllowedError | InvalidLearningPathError | LearningPathLimitReachedError | ConcurrencyError;
export type LearningPathChangeError = LearningPathNotFoundError | ConcurrencyError | InvalidLearningPathError;

/** The path, for whoever puts together the paths of its product (ADR-0170 §9). Anybody else is told it does not exist. */
export async function loadLearningPath(deps: Pick<LearningPathWritingDeps, 'policy'> & { readonly paths: Pick<LearningPathRepository, 'findById'> }, actor: ActorRef, pathId: string): Promise<Result<LearningPath, LearningPathNotFoundError>> {
  const found = await deps.paths.findById(pathId);
  return found.isSome() && deps.policy.allows(actor, found.unwrap().productId, 'EDITOR') ? Ok(found.unwrap()) : Err(new LearningPathNotFoundError());
}

/**
 * An article that is added to a path is one of its product that is not archived; one it already had stays, even archived since. A draft may be in it: the customers see the path without it
 * until it is published. A published path has at least one they read now.
 */
async function checkArticles(deps: LearningPathWritingDeps, path: LearningPath, before: readonly string[]): Promise<Result<void, InvalidLearningPathError>> {
  if (path.articleIds.length === 0) return Ok(undefined);
  const statuses = new Map((await deps.articles.listByProduct(path.productId)).map(({ id, status }) => [id, status]));
  const added = path.articleIds.filter((id) => !before.includes(id));
  if (added.some((id) => (statuses.get(id) ?? 'ARCHIVED') === 'ARCHIVED')) return Err(new InvalidLearningPathError('articleIds', 'INVALID'));
  return path.isPublished && !path.articleIds.some((id) => statuses.get(id) === 'PUBLISHED') ? Err(new InvalidLearningPathError('articleIds', 'NONE_PUBLISHED')) : Ok(undefined);
}

/** ADR-0170 §5, §9: a new path of a product, by one of its editors. Nobody else sees it until it is published. */
export class CreateLearningPath {
  constructor(private readonly deps: LearningPathWritingDeps) {}

  async execute(command: CreateLearningPathCommand): Promise<Result<LearningPathSaved & { readonly pathId: string }, CreateLearningPathError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!this.deps.policy.allows(command.actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    const created = LearningPath.create({ productId, content: command.content }, this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId }));
    if (created.isErr()) return created;
    const path = created.unwrap();
    return this.deps.unitOfWork.run(async (): Promise<Result<LearningPathSaved & { readonly pathId: string }, CreateLearningPathError>> => {
      if ((await this.deps.products.findMany([productId])).length === 0) return Err(new InvalidLearningPathError('productId', 'INVALID'));
      if ((await this.deps.paths.countByProduct(productId)) >= MAX_PATHS) return Err(new LearningPathLimitReachedError(MAX_PATHS));
      const checked = await checkArticles(this.deps, path, []);
      if (checked.isErr()) return checked;
      const saved = await this.deps.paths.save(path);
      return saved.isErr() ? saved : Ok({ pathId: path.id, version: path.version + 1 });
    });
  }
}

/** The one shape of every change to a path, as `ArticleChange` is of those to an article: a change that records nothing saves nothing. */
abstract class LearningPathChange<C extends LearningPathCommand, E> {
  constructor(private readonly deps: LearningPathWritingDeps) {}

  protected abstract decide(path: LearningPath, command: C, ctx: DomainContext): Result<void, E>;
  /** Whether the change leaves the customers something other than what they saw. */
  protected readonly checksArticles: boolean = false;

  execute(command: C): Promise<Result<LearningPathSaved, E | LearningPathChangeError>> {
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<LearningPathSaved, E | LearningPathChangeError>> => {
      const loaded = await loadLearningPath(this.deps, command.actor, command.pathId);
      if (loaded.isErr()) return loaded;
      const path = loaded.unwrap();
      if (path.version !== command.expectedVersion) return Err(new ConcurrencyError('LearningPath', path.id));
      const before = path.articleIds;
      const decided = this.decide(path, command, ctx);
      if (decided.isErr()) return decided;
      if (path.peekEvents().length === 0) return Ok({ version: path.version });
      const checked = this.checksArticles ? await checkArticles(this.deps, path, before) : Ok(undefined);
      if (checked.isErr()) return checked;
      const written = await this.deps.paths.save(path);
      return written.isErr() ? written : Ok({ version: path.version + 1 });
    });
  }
}

/** ADR-0170 §5: its title, its description, its articles and their order. The customers see it at once in a published one. */
export class ChangeLearningPath extends LearningPathChange<ChangeLearningPathCommand, InvalidLearningPathError | LearningPathArchivedError> {
  protected override readonly checksArticles = true;

  protected decide(path: LearningPath, command: ChangeLearningPathCommand, ctx: DomainContext): Result<void, InvalidLearningPathError | LearningPathArchivedError> {
    return path.change(command.content, ctx);
  }
}

export class PublishLearningPath extends LearningPathChange<LearningPathCommand, InvalidLearningPathError | LearningPathArchivedError> {
  protected override readonly checksArticles = true;

  protected decide(path: LearningPath, _command: LearningPathCommand, ctx: DomainContext): Result<void, InvalidLearningPathError | LearningPathArchivedError> {
    return path.publish(ctx);
  }
}

export class ArchiveLearningPath extends LearningPathChange<LearningPathCommand, LearningPathArchivedError> {
  protected decide(path: LearningPath, _command: LearningPathCommand, ctx: DomainContext): Result<void, LearningPathArchivedError> {
    return path.archive(ctx);
  }
}

export class RestoreLearningPath extends LearningPathChange<LearningPathCommand, LearningPathNotArchivedError> {
  protected decide(path: LearningPath, _command: LearningPathCommand, ctx: DomainContext): Result<void, LearningPathNotArchivedError> {
    return path.restore(ctx);
  }
}
