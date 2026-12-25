import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidLearningPathError, LearningPathArchivedError, LearningPathNotArchivedError } from './learning-path.errors.js';
import type { LearningPathField, LearningPathFieldReason } from './learning-path.errors.js';
import { parseLine } from './text-line.js';

/** ADR-0170 §5. Customers see a path only while it is `PUBLISHED`. */
export const LearningPathStatus = {
  DRAFT: 'DRAFT',
  PUBLISHED: 'PUBLISHED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type LearningPathStatus = (typeof LearningPathStatus)[keyof typeof LearningPathStatus];

// Bounds ADR-0170 does not fix: the title and the description are those of an article.
export const MAX_PATH_TITLE = 120;
export const MAX_PATH_DESCRIPTION = 300;
export const MAX_PATH_ARTICLES = 50;
/** The paths one product keeps, archived ones included: so neither its list nor the academy needs pages. */
export const MAX_PATHS = 100;

export const LEARNING_PATH_CREATED = 'knowledge.learning-path-created';
export const LEARNING_PATH_UPDATED = 'knowledge.learning-path-updated';
export const LEARNING_PATH_PUBLISHED = 'knowledge.learning-path-published';
export const LEARNING_PATH_ARCHIVED = 'knowledge.learning-path-archived';
export const LEARNING_PATH_RESTORED = 'knowledge.learning-path-restored';

/** What an editor writes. Never in an event, a log or the audit trail. */
export interface LearningPathContent {
  readonly title: string;
  readonly description: string;
  /** Each once, in the order they are read: it guides, it does not block (ADR-0170 §5). An article may be in several paths. */
  readonly articleIds: readonly string[];
  /** Whether finishing it gives a certificate (ADR-0170 §7). */
  readonly certificate: boolean;
}

export interface LearningPathSnapshot {
  id: string;
  version: number;
  productId: string;
  status: LearningPathStatus;
  content: LearningPathContent;
  createdAt: Date;
  createdBy: string | null;
  /** The last time a person changed the path, and who. */
  updatedAt: Date;
  updatedBy: string | null;
}

const invalid = (field: LearningPathField, reason: LearningPathFieldReason): Result<never, InvalidLearningPathError> => Err(new InvalidLearningPathError(field, reason));

function parseArticleIds(raw: readonly string[]): Result<string[], InvalidLearningPathError> {
  const articleIds: string[] = [];
  for (const value of raw) {
    const articleId = canonicalUuid(value);
    if (articleId === undefined) return invalid('articleIds', 'INVALID');
    if (!articleIds.includes(articleId)) articleIds.push(articleId);
  }
  return articleIds.length > MAX_PATH_ARTICLES ? invalid('articleIds', 'TOO_LONG') : Ok(articleIds);
}

/** The content as it is stored, or the first rule it breaks. Only the title is needed: one that nobody sees yet may be left half written. */
function parseContent(content: LearningPathContent): Result<LearningPathContent, InvalidLearningPathError> {
  const title = parseLine(content.title, MAX_PATH_TITLE);
  if (title.isErr()) return invalid('title', title.unwrapErr());
  if (title.unwrap() === '') return invalid('title', 'REQUIRED');
  const description = parseLine(content.description, MAX_PATH_DESCRIPTION);
  if (description.isErr()) return invalid('description', description.unwrapErr());
  const articleIds = parseArticleIds(content.articleIds);
  return articleIds.isErr() ? articleIds : Ok({ title: title.unwrap(), description: description.unwrap(), articleIds: articleIds.unwrap(), certificate: content.certificate });
}

/** What the customers need of it. */
function checkComplete({ description, articleIds }: LearningPathContent): Result<void, InvalidLearningPathError> {
  if (description === '') return invalid('description', 'REQUIRED');
  return articleIds.length === 0 ? invalid('articleIds', 'REQUIRED') : Ok(undefined);
}

const sameContent = (a: LearningPathContent, b: LearningPathContent): boolean =>
  a.title === b.title && a.description === b.description && a.certificate === b.certificate && a.articleIds.length === b.articleIds.length && a.articleIds.every((id, i) => b.articleIds[i] === id);

const copyOf = (state: LearningPathSnapshot): LearningPathSnapshot => ({ ...state, content: { ...state.content, articleIds: [...state.content.articleIds] } });
const agentOf = (ctx: DomainContext): string | null => (ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null);

/**
 * ADR-0170 §5: articles of ONE product, in the order they are read. A change to a published path is seen at once: it says which articles, and each of them has drafts and versions of its own.
 * What each person completed is not here (`LearningProgressStore`). The use cases decide who may do what and check that the articles are of the product.
 */
export class LearningPath extends AggregateRoot<string> {
  private constructor(private state: LearningPathSnapshot) {
    super(state.id, state.version);
  }

  static create(input: { readonly productId: string; readonly content: LearningPathContent }, ctx: DomainContext): Result<LearningPath, InvalidLearningPathError> {
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return invalid('productId', 'INVALID');
    const content = parseContent(input.content);
    if (content.isErr()) return content;
    const agentId = agentOf(ctx);
    const path = new LearningPath({ id: ctx.nextId(), version: 0, productId, status: LearningPathStatus.DRAFT, content: content.unwrap(), createdAt: ctx.now, createdBy: agentId, updatedAt: ctx.now, updatedBy: agentId });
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
    return this.state.status === LearningPathStatus.PUBLISHED;
  }

  get articleIds(): readonly string[] {
    return [...this.state.content.articleIds];
  }

  /** Replaces the whole content. Changes nothing, and records nothing, when it is what was already there. */
  change(next: LearningPathContent, ctx: DomainContext): Result<void, InvalidLearningPathError | LearningPathArchivedError> {
    if (this.state.status === LearningPathStatus.ARCHIVED) return Err(new LearningPathArchivedError());
    const parsed = parseContent(next);
    if (parsed.isErr()) return parsed;
    const content = parsed.unwrap();
    if (sameContent(content, this.state.content)) return Ok(undefined);
    const complete = this.isPublished ? checkComplete(content) : Ok(undefined);
    if (complete.isErr()) return complete;
    this.update({ content }, LEARNING_PATH_UPDATED, ctx);
    return Ok(undefined);
  }

  /** The customers see it. Changes nothing in one they already see. */
  publish(ctx: DomainContext): Result<void, InvalidLearningPathError | LearningPathArchivedError> {
    if (this.state.status === LearningPathStatus.ARCHIVED) return Err(new LearningPathArchivedError());
    if (this.isPublished) return Ok(undefined);
    const complete = checkComplete(this.state.content);
    if (complete.isErr()) return complete;
    this.update({ status: LearningPathStatus.PUBLISHED }, LEARNING_PATH_PUBLISHED, ctx);
    return Ok(undefined);
  }

  /** The customers stop seeing it. Whoever finished it, finished it. */
  archive(ctx: DomainContext): Result<void, LearningPathArchivedError> {
    if (this.state.status === LearningPathStatus.ARCHIVED) return Err(new LearningPathArchivedError());
    this.update({ status: LearningPathStatus.ARCHIVED }, LEARNING_PATH_ARCHIVED, ctx);
    return Ok(undefined);
  }

  /** It comes back as a draft, never straight to the customers. */
  restore(ctx: DomainContext): Result<void, LearningPathNotArchivedError> {
    if (this.state.status !== LearningPathStatus.ARCHIVED) return Err(new LearningPathNotArchivedError());
    this.update({ status: LearningPathStatus.DRAFT }, LEARNING_PATH_RESTORED, ctx);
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
    this.record(eventOf(type, { type: 'LearningPath', id: this.id, productId: this.state.productId }, { pathId: this.id, productId: this.state.productId }, ctx));
  }
}
