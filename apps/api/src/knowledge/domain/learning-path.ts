import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ARTICLE_LANGUAGES } from './article.js';
import type { ArticleLanguage } from './article.js';
import { parseIds, parseTitle, parseTranslations, sameIds, sameSet, sameWords } from './catalogue-content.js';
import type { TranslatedWords } from './catalogue-content.js';
import { CourseStatus, MAX_COURSE_DESCRIPTION, MAX_COURSE_TITLE } from './course.js';
import { InvalidLearningPathError, LearningPathArchivedError, LearningPathNotArchivedError } from './learning-path.errors.js';
import type { LearningPathField, LearningPathFieldReason } from './learning-path.errors.js';
import { parseLine } from './text-line.js';

/** ADR-0177 §3: a path has the states of a course, and the bounds of its words. */
export type LearningPathStatus = CourseStatus;
export type LearningPathTranslation = TranslatedWords;

export const MAX_PATH_COURSES = 20;
/** The paths one product keeps, archived ones included. */
export const MAX_PATHS = 50;

export const LEARNING_PATH_CREATED = 'knowledge.learning-path-created';
export const LEARNING_PATH_UPDATED = 'knowledge.learning-path-updated';
export const LEARNING_PATH_PUBLISHED = 'knowledge.learning-path-published';
export const LEARNING_PATH_ARCHIVED = 'knowledge.learning-path-archived';
export const LEARNING_PATH_RESTORED = 'knowledge.learning-path-restored';

/** What an editor writes. Never in an event, a log or the audit trail. */
export interface LearningPathContent {
  readonly title: string;
  readonly description: string;
  /** Each once, in the order they are taken: it guides, it does not block. A course may be in several paths. */
  readonly courseIds: readonly string[];
  /** Whether finishing it gives a certificate, apart from those of its courses (ADR-0177 §3). */
  readonly certificate: boolean;
  readonly language: ArticleLanguage;
  readonly translations: readonly LearningPathTranslation[];
}

/** As an editor sends it: the languages, left out by who does not know of them, stay as they are. */
export type WrittenLearningPathContent = Omit<LearningPathContent, 'language' | 'translations'> & {
  readonly language?: ArticleLanguage | undefined;
  readonly translations?: readonly LearningPathTranslation[] | undefined;
};

export interface LearningPathSnapshot {
  id: string;
  version: number;
  productId: string;
  status: LearningPathStatus;
  content: LearningPathContent;
  createdAt: Date;
  createdBy: string | null;
  updatedAt: Date;
  updatedBy: string | null;
}

const invalid = (field: LearningPathField, reason: LearningPathFieldReason): Result<never, InvalidLearningPathError> => Err(new InvalidLearningPathError(field, reason));

function parseContent({ language = ARTICLE_LANGUAGES[0], translations: others = [], ...content }: WrittenLearningPathContent): Result<LearningPathContent, InvalidLearningPathError> {
  const title = parseTitle(content.title, MAX_COURSE_TITLE, 'title', invalid);
  if (title.isErr()) return title;
  const description = parseLine(content.description, MAX_COURSE_DESCRIPTION);
  if (description.isErr()) return invalid('description', description.unwrapErr());
  const courseIds = parseIds(content.courseIds, MAX_PATH_COURSES, 'courseIds', invalid);
  if (courseIds.isErr()) return courseIds;
  if (!ARTICLE_LANGUAGES.includes(language)) return invalid('language', 'INVALID');
  const translations = parseTranslations(others, language, { title: MAX_COURSE_TITLE, description: MAX_COURSE_DESCRIPTION }, 'translations', invalid);
  if (translations.isErr()) return translations;
  return Ok({ title: title.unwrap(), description: description.unwrap(), courseIds: courseIds.unwrap(), certificate: content.certificate, language, translations: translations.unwrap() });
}

/** What the customers need of it. */
function checkComplete({ description, courseIds }: LearningPathContent): Result<void, InvalidLearningPathError> {
  if (description === '') return invalid('description', 'REQUIRED');
  return courseIds.length === 0 ? invalid('courseIds', 'REQUIRED') : Ok(undefined);
}

const sameContent = (a: LearningPathContent, b: LearningPathContent): boolean =>
  sameWords(a, b) && a.certificate === b.certificate && sameIds(a.courseIds, b.courseIds) && sameSet(a.translations, b.translations, sameWords);

const copyOf = (state: LearningPathSnapshot): LearningPathSnapshot => ({
  ...state,
  content: { ...state.content, courseIds: [...state.content.courseIds], translations: state.content.translations.map((translation) => ({ ...translation })) },
});
const agentOf = (ctx: DomainContext): string | null => (ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null);

/**
 * A path (ADR-0177 §3): courses of ONE product, in the order they are taken. It has no exam of its own. What each person finished is not here (`LearningProgressStore`). The use cases decide who may
 * do what and check that the courses are of the product.
 */
export class LearningPath extends AggregateRoot<string> {
  private constructor(private state: LearningPathSnapshot) {
    super(state.id, state.version);
  }

  static create(input: { readonly productId: string; readonly content: WrittenLearningPathContent }, ctx: DomainContext): Result<LearningPath, InvalidLearningPathError> {
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return invalid('productId', 'INVALID');
    const content = parseContent(input.content);
    if (content.isErr()) return content;
    const agentId = agentOf(ctx);
    const path = new LearningPath({ id: ctx.nextId(), version: 0, productId, status: CourseStatus.DRAFT, content: content.unwrap(), createdAt: ctx.now, createdBy: agentId, updatedAt: ctx.now, updatedBy: agentId });
    path.emit(LEARNING_PATH_CREATED, ctx);
    return Ok(path);
  }

  static fromSnapshot(snapshot: LearningPathSnapshot): LearningPath {
    return new LearningPath(copyOf(snapshot));
  }

  get productId(): string {
    return this.state.productId;
  }

  get isPublished(): boolean {
    return this.state.status === CourseStatus.PUBLISHED;
  }

  get courseIds(): readonly string[] {
    return [...this.state.content.courseIds];
  }

  /** Replaces the whole content. Changes nothing, and records nothing, when it is what was already there. */
  change(next: WrittenLearningPathContent, ctx: DomainContext): Result<void, InvalidLearningPathError | LearningPathArchivedError> {
    if (this.state.status === CourseStatus.ARCHIVED) return Err(new LearningPathArchivedError());
    const { language, translations } = this.state.content;
    const parsed = parseContent({ ...next, language: next.language ?? language, translations: next.translations ?? translations });
    if (parsed.isErr()) return parsed;
    const content = parsed.unwrap();
    if (sameContent(content, this.state.content)) return Ok(undefined);
    const complete = this.isPublished ? checkComplete(content) : Ok(undefined);
    if (complete.isErr()) return complete;
    this.update({ content }, LEARNING_PATH_UPDATED, ctx);
    return Ok(undefined);
  }

  publish(ctx: DomainContext): Result<void, InvalidLearningPathError | LearningPathArchivedError> {
    if (this.state.status === CourseStatus.ARCHIVED) return Err(new LearningPathArchivedError());
    if (this.isPublished) return Ok(undefined);
    const complete = checkComplete(this.state.content);
    if (complete.isErr()) return complete;
    this.update({ status: CourseStatus.PUBLISHED }, LEARNING_PATH_PUBLISHED, ctx);
    return Ok(undefined);
  }

  /** The customers stop seeing it. Whoever finished it, finished it. */
  archive(ctx: DomainContext): Result<void, LearningPathArchivedError> {
    if (this.state.status === CourseStatus.ARCHIVED) return Err(new LearningPathArchivedError());
    this.update({ status: CourseStatus.ARCHIVED }, LEARNING_PATH_ARCHIVED, ctx);
    return Ok(undefined);
  }

  /** It comes back as a draft, never straight to the customers. */
  restore(ctx: DomainContext): Result<void, LearningPathNotArchivedError> {
    if (this.state.status !== CourseStatus.ARCHIVED) return Err(new LearningPathNotArchivedError());
    this.update({ status: CourseStatus.DRAFT }, LEARNING_PATH_RESTORED, ctx);
    return Ok(undefined);
  }

  toSnapshot(): LearningPathSnapshot {
    return copyOf({ ...this.state, version: this.version });
  }

  private update(next: Partial<Pick<LearningPathSnapshot, 'status' | 'content'>>, type: string, ctx: DomainContext): void {
    this.state = { ...this.state, ...next, updatedAt: ctx.now, updatedBy: agentOf(ctx) };
    this.emit(type, ctx);
  }

  private emit(type: string, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'LearningPath', id: this.id, productId: this.state.productId }, { learningPathId: this.id, productId: this.state.productId }, ctx));
  }
}
