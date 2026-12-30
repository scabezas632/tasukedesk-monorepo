import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ArticleImageRepository } from '../domain/article-image.repository.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import { uploadedImageOf } from '../domain/course-image.js';
import { InvalidCourseError, CourseLimitReachedError, CourseNotFoundError } from '../domain/course.errors.js';
import type { CourseArchivedError, CourseNotArchivedError } from '../domain/course.errors.js';
import type { CourseRepository } from '../domain/course.repository.js';
import { Course, MAX_COURSES } from '../domain/course.js';
import type { WrittenCourseContent } from '../domain/course.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';

export interface CourseWritingDeps {
  readonly courses: CourseRepository;
  readonly articles: Pick<ArticleRepository, 'listByProduct'>;
  readonly images: Pick<ArticleImageRepository, 'use'>;
  /** Whether the product exists in the organization: a role naming a product is not proof of it. */
  readonly products: KnowledgeProductDirectory;
  readonly policy: KnowledgeAccessPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface CreateCourseCommand {
  readonly actor: ActorRef;
  /** The caller's text. */
  readonly productId: string;
  readonly content: WrittenCourseContent;
  readonly correlationId?: string | undefined;
}

export interface CourseCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly courseId: string;
  /** The version the caller read. The course changed since: 409, and nothing is written over what somebody else did. */
  readonly expectedVersion: number;
  readonly correlationId?: string | undefined;
}

export interface ChangeCourseCommand extends CourseCommand {
  readonly content: WrittenCourseContent;
}

/** The version the course is left with: what the next change of the same caller names. */
export interface CourseSaved {
  readonly version: number;
}

export type CreateCourseError = ArticleNotAllowedError | InvalidCourseError | CourseLimitReachedError | ConcurrencyError;
export type CourseChangeError = CourseNotFoundError | ConcurrencyError | InvalidCourseError;

/** The course, for whoever puts together the courses of its product (ADR-0170 §9). Anybody else is told it does not exist. */
export async function loadCourse(deps: Pick<CourseWritingDeps, 'policy'> & { readonly courses: Pick<CourseRepository, 'findById'> }, actor: ActorRef, courseId: string): Promise<Result<Course, CourseNotFoundError>> {
  const found = await deps.courses.findById(courseId);
  return found.isSome() && deps.policy.allows(actor, found.unwrap().productId, 'EDITOR') ? Ok(found.unwrap()) : Err(new CourseNotFoundError());
}

/**
 * An article that is added to a course is one of its product that is not archived; one it already had stays, even archived since. A draft may be in it: the customers see the course without it
 * until it is published. A published course has at least one they read now.
 */
async function checkArticles(deps: CourseWritingDeps, course: Course, before: readonly string[]): Promise<Result<void, InvalidCourseError>> {
  if (course.articleIds.length === 0) return Ok(undefined);
  const statuses = new Map((await deps.articles.listByProduct(course.productId)).map(({ id, status }) => [id, status]));
  const added = course.articleIds.filter((id) => !before.includes(id));
  if (added.some((id) => (statuses.get(id) ?? 'ARCHIVED') === 'ARCHIVED')) return Err(new InvalidCourseError('articleIds', 'INVALID'));
  return course.isPublished && !course.articleIds.some((id) => statuses.get(id) === 'PUBLISHED') ? Err(new InvalidCourseError('articleIds', 'NONE_PUBLISHED')) : Ok(undefined);
}

/**
 * ADR-0182 §2: an uploaded image that a course takes is one of its product, and is marked as used in the unit of work that saves it, so the sweep of the unused ones and the save never both win.
 * The one it had `before` is marked too: it stays for a while, for whoever puts it back. The one it keeps is not asked for again.
 */
async function takeImage(deps: CourseWritingDeps, course: Course, before: string | undefined, at: Date): Promise<Result<void, InvalidCourseError>> {
  const named = uploadedImageOf(course.image);
  if (named === before) return Ok(undefined);
  const missing = await deps.images.use(course.productId, [named, before].filter((id) => id !== undefined), at);
  return named !== undefined && missing.includes(named) ? Err(new InvalidCourseError('image', 'IMAGE_NOT_FOUND')) : Ok(undefined);
}

/** ADR-0170 §5, §9: a new course of a product, by one of its editors. Nobody else sees it until it is published. */
export class CreateCourse {
  constructor(private readonly deps: CourseWritingDeps) {}

  async execute(command: CreateCourseCommand): Promise<Result<CourseSaved & { readonly courseId: string }, CreateCourseError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!this.deps.policy.allows(command.actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const created = Course.create({ productId, content: command.content }, ctx);
    if (created.isErr()) return created;
    const course = created.unwrap();
    return this.deps.unitOfWork.run(async (): Promise<Result<CourseSaved & { readonly courseId: string }, CreateCourseError>> => {
      if ((await this.deps.products.findMany([productId])).length === 0) return Err(new InvalidCourseError('productId', 'INVALID'));
      if ((await this.deps.courses.countByProduct(productId)) >= MAX_COURSES) return Err(new CourseLimitReachedError(MAX_COURSES));
      const checked = await checkArticles(this.deps, course, []);
      if (checked.isErr()) return checked;
      const taken = await takeImage(this.deps, course, undefined, ctx.now);
      if (taken.isErr()) return taken;
      const saved = await this.deps.courses.save(course);
      return saved.isErr() ? saved : Ok({ courseId: course.id, version: course.version + 1 });
    });
  }
}

/** The one shape of every change to a course, as `ArticleChange` is of those to an article: a change that records nothing saves nothing. */
abstract class CourseChange<C extends CourseCommand, E> {
  constructor(private readonly deps: CourseWritingDeps) {}

  protected abstract decide(course: Course, command: C, ctx: DomainContext): Result<void, E>;
  /** Whether the change leaves the customers something other than what they saw. */
  protected readonly checksArticles: boolean = false;

  execute(command: C): Promise<Result<CourseSaved, E | CourseChangeError>> {
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<CourseSaved, E | CourseChangeError>> => {
      const loaded = await loadCourse(this.deps, command.actor, command.courseId);
      if (loaded.isErr()) return loaded;
      const course = loaded.unwrap();
      if (course.version !== command.expectedVersion) return Err(new ConcurrencyError('Course', course.id));
      const [before, image] = [course.articleIds, uploadedImageOf(course.image)];
      const decided = this.decide(course, command, ctx);
      if (decided.isErr()) return decided;
      if (course.peekEvents().length === 0) return Ok({ version: course.version });
      const checked = this.checksArticles ? await checkArticles(this.deps, course, before) : Ok(undefined);
      if (checked.isErr()) return checked;
      const taken = await takeImage(this.deps, course, image, ctx.now);
      if (taken.isErr()) return taken;
      const written = await this.deps.courses.save(course);
      return written.isErr() ? written : Ok({ version: course.version + 1 });
    });
  }
}

/** ADR-0170 §5: its title, its description, its articles and their order. The customers see it at once in a published one. */
export class ChangeCourse extends CourseChange<ChangeCourseCommand, InvalidCourseError | CourseArchivedError> {
  protected override readonly checksArticles = true;

  protected decide(course: Course, command: ChangeCourseCommand, ctx: DomainContext): Result<void, InvalidCourseError | CourseArchivedError> {
    return course.change(command.content, ctx);
  }
}

export class PublishCourse extends CourseChange<CourseCommand, InvalidCourseError | CourseArchivedError> {
  protected override readonly checksArticles = true;

  protected decide(course: Course, _command: CourseCommand, ctx: DomainContext): Result<void, InvalidCourseError | CourseArchivedError> {
    return course.publish(ctx);
  }
}

export class ArchiveCourse extends CourseChange<CourseCommand, CourseArchivedError> {
  protected decide(course: Course, _command: CourseCommand, ctx: DomainContext): Result<void, CourseArchivedError> {
    return course.archive(ctx);
  }
}

export class RestoreCourse extends CourseChange<CourseCommand, CourseNotArchivedError> {
  protected decide(course: Course, _command: CourseCommand, ctx: DomainContext): Result<void, CourseNotArchivedError> {
    return course.restore(ctx);
  }
}
