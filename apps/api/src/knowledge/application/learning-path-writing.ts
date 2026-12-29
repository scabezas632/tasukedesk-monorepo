import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { CourseRepository } from '../domain/course.repository.js';
import { InvalidLearningPathError, LearningPathLimitReachedError, LearningPathNotFoundError } from '../domain/learning-path.errors.js';
import type { LearningPathArchivedError, LearningPathNotArchivedError } from '../domain/learning-path.errors.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { LearningPath, MAX_PATHS } from '../domain/learning-path.js';
import type { WrittenLearningPathContent } from '../domain/learning-path.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';

export interface LearningPathWritingDeps {
  readonly learningPaths: LearningPathRepository;
  readonly courses: Pick<CourseRepository, 'listByProduct'>;
  readonly products: KnowledgeProductDirectory;
  readonly policy: KnowledgeAccessPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface CreateLearningPathCommand {
  readonly actor: ActorRef;
  /** The caller's text. */
  readonly productId: string;
  readonly content: WrittenLearningPathContent;
  readonly correlationId?: string | undefined;
}

export interface LearningPathCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly learningPathId: string;
  /** The version the caller read. */
  readonly expectedVersion: number;
  readonly correlationId?: string | undefined;
}

export interface ChangeLearningPathCommand extends LearningPathCommand {
  readonly content: WrittenLearningPathContent;
}

export interface LearningPathSaved {
  readonly version: number;
}

export type CreateLearningPathError = ArticleNotAllowedError | InvalidLearningPathError | LearningPathLimitReachedError | ConcurrencyError;
export type LearningPathChangeError = LearningPathNotFoundError | ConcurrencyError | InvalidLearningPathError;

/** The path, for whoever puts together those of its product: the same who write its courses (ADR-0170 §9). Anybody else is told it does not exist. */
export async function loadLearningPath(
  deps: Pick<LearningPathWritingDeps, 'policy'> & { readonly learningPaths: Pick<LearningPathRepository, 'findById'> },
  actor: ActorRef,
  learningPathId: string,
): Promise<Result<LearningPath, LearningPathNotFoundError>> {
  const found = await deps.learningPaths.findById(learningPathId);
  return found.isSome() && deps.policy.allows(actor, found.unwrap().productId, 'EDITOR') ? Ok(found.unwrap()) : Err(new LearningPathNotFoundError());
}

/** As a course checks its articles: an added course is one of the product that is not archived, one it had stays, and a published path has a published one. */
async function checkCourses(deps: LearningPathWritingDeps, path: LearningPath, before: readonly string[]): Promise<Result<void, InvalidLearningPathError>> {
  if (path.courseIds.length === 0) return Ok(undefined);
  const statuses = new Map((await deps.courses.listByProduct(path.productId)).map(({ id, status }) => [id, status]));
  const added = path.courseIds.filter((id) => !before.includes(id));
  if (added.some((id) => (statuses.get(id) ?? 'ARCHIVED') === 'ARCHIVED')) return Err(new InvalidLearningPathError('courseIds', 'INVALID'));
  return path.isPublished && !path.courseIds.some((id) => statuses.get(id) === 'PUBLISHED') ? Err(new InvalidLearningPathError('courseIds', 'NONE_PUBLISHED')) : Ok(undefined);
}

/** ADR-0177 §3: a new path of a product, by one of its editors. Nobody else sees it until it is published. */
export class CreateLearningPath {
  constructor(private readonly deps: LearningPathWritingDeps) {}

  async execute(command: CreateLearningPathCommand): Promise<Result<LearningPathSaved & { readonly learningPathId: string }, CreateLearningPathError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!this.deps.policy.allows(command.actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    const created = LearningPath.create({ productId, content: command.content }, this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId }));
    if (created.isErr()) return created;
    const path = created.unwrap();
    return this.deps.unitOfWork.run(async (): Promise<Result<LearningPathSaved & { readonly learningPathId: string }, CreateLearningPathError>> => {
      if ((await this.deps.products.findMany([productId])).length === 0) return Err(new InvalidLearningPathError('productId', 'INVALID'));
      if ((await this.deps.learningPaths.countByProduct(productId)) >= MAX_PATHS) return Err(new LearningPathLimitReachedError(MAX_PATHS));
      const checked = await checkCourses(this.deps, path, []);
      if (checked.isErr()) return checked;
      const saved = await this.deps.learningPaths.save(path);
      return saved.isErr() ? saved : Ok({ learningPathId: path.id, version: path.version + 1 });
    });
  }
}

/** The one shape of every change to a path, as that of a course. */
abstract class LearningPathChange<C extends LearningPathCommand, E> {
  constructor(private readonly deps: LearningPathWritingDeps) {}

  protected abstract decide(path: LearningPath, command: C, ctx: DomainContext): Result<void, E>;
  protected readonly checksCourses: boolean = false;

  execute(command: C): Promise<Result<LearningPathSaved, E | LearningPathChangeError>> {
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<LearningPathSaved, E | LearningPathChangeError>> => {
      const loaded = await loadLearningPath(this.deps, command.actor, command.learningPathId);
      if (loaded.isErr()) return loaded;
      const path = loaded.unwrap();
      if (path.version !== command.expectedVersion) return Err(new ConcurrencyError('LearningPath', path.id));
      const before = path.courseIds;
      const decided = this.decide(path, command, ctx);
      if (decided.isErr()) return decided;
      if (path.peekEvents().length === 0) return Ok({ version: path.version });
      const checked = this.checksCourses ? await checkCourses(this.deps, path, before) : Ok(undefined);
      if (checked.isErr()) return checked;
      const written = await this.deps.learningPaths.save(path);
      return written.isErr() ? written : Ok({ version: path.version + 1 });
    });
  }
}

export class ChangeLearningPath extends LearningPathChange<ChangeLearningPathCommand, InvalidLearningPathError | LearningPathArchivedError> {
  protected override readonly checksCourses = true;

  protected decide(path: LearningPath, command: ChangeLearningPathCommand, ctx: DomainContext): Result<void, InvalidLearningPathError | LearningPathArchivedError> {
    return path.change(command.content, ctx);
  }
}

export class PublishLearningPath extends LearningPathChange<LearningPathCommand, InvalidLearningPathError | LearningPathArchivedError> {
  protected override readonly checksCourses = true;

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
