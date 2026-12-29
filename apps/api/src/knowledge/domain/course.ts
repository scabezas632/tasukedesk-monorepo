import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ARTICLE_LANGUAGES } from './article.js';
import type { ArticleLanguage } from './article.js';
import { InvalidCourseError, CourseArchivedError, CourseNotArchivedError } from './course.errors.js';
import type { CourseField, CourseFieldReason } from './course.errors.js';
import { parseLine } from './text-line.js';

/** ADR-0170 §5. Customers see a course only while it is `PUBLISHED`. */
export const CourseStatus = {
  DRAFT: 'DRAFT',
  PUBLISHED: 'PUBLISHED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type CourseStatus = (typeof CourseStatus)[keyof typeof CourseStatus];

// Bounds ADR-0170 does not fix: the title and the description are those of an article.
export const MAX_COURSE_TITLE = 120;
export const MAX_COURSE_DESCRIPTION = 300;
export const MAX_COURSE_ARTICLES = 50;
export const MAX_COURSE_SECTIONS = 20;
/** The courses one product keeps, archived ones included: so neither its list nor the academy needs pages. */
export const MAX_COURSES = 100;

export const COURSE_CREATED = 'knowledge.course-created';
export const COURSE_UPDATED = 'knowledge.course-updated';
export const COURSE_PUBLISHED = 'knowledge.course-published';
export const COURSE_ARCHIVED = 'knowledge.course-archived';
export const COURSE_RESTORED = 'knowledge.course-restored';

/** ADR-0172 §5: what a course says in another language. Half written, the customers are told of the course in the original. */
export interface CourseTranslation {
  readonly language: ArticleLanguage;
  readonly title: string;
  readonly description: string;
}

/** ADR-0177 §2: a title and nothing else of its own. It has no id: the list of sections is written whole. */
export interface CourseSection {
  readonly title: string;
  /** In the languages other than the original of the course. */
  readonly translations: readonly { readonly language: ArticleLanguage; readonly title: string }[];
  readonly articleIds: readonly string[];
}

/** What an editor writes. Never in an event, a log or the audit trail. */
export interface CourseContent {
  readonly title: string;
  readonly description: string;
  /** Each once, in the order they are read: it guides, it does not block (ADR-0170 §5). An article may be in several courses. */
  readonly articleIds: readonly string[];
  /** Whether finishing it gives a certificate (ADR-0170 §7). */
  readonly certificate: boolean;
  /** The one its title and its description are in. */
  readonly language: ArticleLanguage;
  readonly translations: readonly CourseTranslation[];
  /** None, or all the articles split among them: `articleIds` is theirs one after another (ADR-0177 §2). */
  readonly sections: readonly CourseSection[];
}

/** As an editor sends it: the languages and the sections, left out by who does not know of them, stay as they are. */
export type WrittenCourseContent = Omit<CourseContent, 'language' | 'translations' | 'sections'> & {
  readonly language?: ArticleLanguage | undefined;
  readonly translations?: readonly CourseTranslation[] | undefined;
  readonly sections?: readonly CourseSection[] | undefined;
};

export interface CourseSnapshot {
  id: string;
  version: number;
  productId: string;
  status: CourseStatus;
  content: CourseContent;
  createdAt: Date;
  createdBy: string | null;
  /** The last time a person changed the course, and who. */
  updatedAt: Date;
  updatedBy: string | null;
}

const invalid = (field: CourseField, reason: CourseFieldReason): Result<never, InvalidCourseError> => Err(new InvalidCourseError(field, reason));

function parseArticleIds(raw: readonly string[], field: CourseField = 'articleIds'): Result<string[], InvalidCourseError> {
  const articleIds: string[] = [];
  for (const value of raw) {
    const articleId = canonicalUuid(value);
    if (articleId === undefined) return invalid(field, 'INVALID');
    if (!articleIds.includes(articleId)) articleIds.push(articleId);
  }
  return articleIds.length > MAX_COURSE_ARTICLES ? invalid(field, 'TOO_LONG') : Ok(articleIds);
}

/** The words of each language other than the original, each within its bound. One that says nothing is none. */
function parseTranslations<K extends string>(
  raw: readonly NoInfer<{ readonly language: ArticleLanguage } & Readonly<Record<K, string>>>[],
  original: ArticleLanguage,
  bounds: Readonly<Record<K, number>>,
  field: CourseField,
): Result<({ language: ArticleLanguage } & Record<K, string>)[], InvalidCourseError> {
  const translations: ({ language: ArticleLanguage } & Record<K, string>)[] = [];
  for (const translation of raw) {
    const { language } = translation;
    if (!ARTICLE_LANGUAGES.includes(language) || language === original || translations.some((other) => other.language === language)) return invalid(field, 'INVALID');
    const words = {} as Record<K, string>;
    for (const key of Object.keys(bounds) as K[]) {
      const word = parseLine(translation[key], bounds[key]);
      if (word.isErr()) return invalid(field, word.unwrapErr());
      words[key] = word.unwrap();
    }
    if (Object.values(words).some((word) => word !== '')) translations.push({ language, ...words });
  }
  return Ok(translations);
}

/** A title of a course or of a section: the one thing each needs. */
function parseTitle(raw: string, field: CourseField): Result<string, InvalidCourseError> {
  const title = parseLine(raw, MAX_COURSE_TITLE);
  if (title.isErr()) return invalid(field, title.unwrapErr());
  return title.unwrap() === '' ? invalid(field, 'REQUIRED') : Ok(title.unwrap());
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => b[i] === id);

/** ADR-0177 §2: with sections, every article is in exactly one, and they are read in the order of the course. */
function parseSections(raw: readonly CourseSection[], original: ArticleLanguage, articleIds: readonly string[]): Result<CourseSection[], InvalidCourseError> {
  if (raw.length > MAX_COURSE_SECTIONS) return invalid('sections', 'TOO_MANY');
  const sections: CourseSection[] = [];
  for (const section of raw) {
    const title = parseTitle(section.title, 'sections');
    if (title.isErr()) return title;
    const translations = parseTranslations(section.translations, original, { title: MAX_COURSE_TITLE }, 'sections');
    if (translations.isErr()) return translations;
    const inside = parseArticleIds(section.articleIds, 'sections');
    if (inside.isErr()) return inside;
    sections.push({ title: title.unwrap(), translations: translations.unwrap(), articleIds: inside.unwrap() });
  }
  if (sections.length === 0) return Ok(sections);
  const placed = sections.flatMap((section) => section.articleIds);
  if (new Set(placed).size < placed.length) return invalid('sections', 'REPEATED');
  if (placed.some((id) => !articleIds.includes(id))) return invalid('sections', 'NOT_LISTED');
  if (placed.length < articleIds.length) return invalid('sections', 'UNPLACED');
  return sameIds(placed, articleIds) ? Ok(sections) : invalid('sections', 'MISORDERED');
}

/** The content as it is stored, or the first rule it breaks. Only the titles are needed: one that nobody sees yet may be left half written. */
function parseContent({ language = ARTICLE_LANGUAGES[0], translations: others = [], sections: parts = [], ...content }: WrittenCourseContent): Result<CourseContent, InvalidCourseError> {
  const title = parseTitle(content.title, 'title');
  if (title.isErr()) return title;
  const description = parseLine(content.description, MAX_COURSE_DESCRIPTION);
  if (description.isErr()) return invalid('description', description.unwrapErr());
  const articleIds = parseArticleIds(content.articleIds);
  if (articleIds.isErr()) return articleIds;
  if (!ARTICLE_LANGUAGES.includes(language)) return invalid('language', 'INVALID');
  const translations = parseTranslations(others, language, { title: MAX_COURSE_TITLE, description: MAX_COURSE_DESCRIPTION }, 'translations');
  if (translations.isErr()) return translations;
  const sections = parseSections(parts, language, articleIds.unwrap());
  if (sections.isErr()) return sections;
  return Ok({ title: title.unwrap(), description: description.unwrap(), articleIds: articleIds.unwrap(), certificate: content.certificate, language, translations: translations.unwrap(), sections: sections.unwrap() });
}

/** What the customers need of it. */
function checkComplete({ description, articleIds }: CourseContent): Result<void, InvalidCourseError> {
  if (description === '') return invalid('description', 'REQUIRED');
  return articleIds.length === 0 ? invalid('articleIds', 'REQUIRED') : Ok(undefined);
}

const sameWords = (a: CourseTranslation, b: CourseTranslation): boolean => a.language === b.language && a.title === b.title && a.description === b.description;
/** The order of the translations says nothing. */
const sameSet = <T>(a: readonly T[], b: readonly T[], same: (one: T, other: T) => boolean): boolean => a.length === b.length && a.every((one) => b.some((other) => same(one, other)));
const sameSection = (a: CourseSection, b: CourseSection | undefined): boolean =>
  b !== undefined && a.title === b.title && sameIds(a.articleIds, b.articleIds) && sameSet(a.translations, b.translations, (one, other) => one.language === other.language && one.title === other.title);
const sameContent = (a: CourseContent, b: CourseContent): boolean =>
  sameWords(a, b) &&
  a.certificate === b.certificate &&
  sameIds(a.articleIds, b.articleIds) &&
  sameSet(a.translations, b.translations, sameWords) &&
  a.sections.length === b.sections.length &&
  a.sections.every((section, i) => sameSection(section, b.sections[i]));

const copyOfSection = ({ title, translations, articleIds }: CourseSection): CourseSection => ({ title, translations: translations.map((translation) => ({ ...translation })), articleIds: [...articleIds] });
const copyOf = (state: CourseSnapshot): CourseSnapshot => ({
  ...state,
  content: { ...state.content, articleIds: [...state.content.articleIds], translations: state.content.translations.map((translation) => ({ ...translation })), sections: state.content.sections.map(copyOfSection) },
});
const agentOf = (ctx: DomainContext): string | null => (ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null);

/**
 * A course (ADR-0170 §5, ADR-0177 §1): articles of ONE product, in the order they are read. A change to a published course is seen at once: it says which articles, and each of them has drafts and versions of its own.
 * What each person completed is not here (`LearningProgressStore`). The use cases decide who may do what and check that the articles are of the product.
 */
export class Course extends AggregateRoot<string> {
  private constructor(private state: CourseSnapshot) {
    super(state.id, state.version);
  }

  static create(input: { readonly productId: string; readonly content: WrittenCourseContent }, ctx: DomainContext): Result<Course, InvalidCourseError> {
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return invalid('productId', 'INVALID');
    const content = parseContent(input.content);
    if (content.isErr()) return content;
    const agentId = agentOf(ctx);
    const course = new Course({ id: ctx.nextId(), version: 0, productId, status: CourseStatus.DRAFT, content: content.unwrap(), createdAt: ctx.now, createdBy: agentId, updatedAt: ctx.now, updatedBy: agentId });
    course.emit(COURSE_CREATED, ctx);
    return Ok(course);
  }

  static fromSnapshot(snapshot: CourseSnapshot): Course {
    return new Course(copyOf(snapshot));
  }

  get productId(): string {
    return this.state.productId;
  }

  get isPublished(): boolean {
    return this.state.status === CourseStatus.PUBLISHED;
  }

  /** The one it is written in; the others are translations of it. */
  get language(): ArticleLanguage {
    return this.state.content.language;
  }

  get articleIds(): readonly string[] {
    return [...this.state.content.articleIds];
  }

  /** Replaces the whole content. Changes nothing, and records nothing, when it is what was already there. */
  change(next: WrittenCourseContent, ctx: DomainContext): Result<void, InvalidCourseError | CourseArchivedError> {
    if (this.state.status === CourseStatus.ARCHIVED) return Err(new CourseArchivedError());
    const { language, translations, sections, articleIds } = this.state.content;
    if (next.sections === undefined && sections.length > 0) {
      const listed = parseArticleIds(next.articleIds);
      if (listed.isErr()) return listed;
      if (!sameIds(listed.unwrap(), articleIds)) return invalid('sections', 'NEEDED'); // nothing says where each one goes now
    }
    const parsed = parseContent({ ...next, language: next.language ?? language, translations: next.translations ?? translations, sections: next.sections ?? sections });
    if (parsed.isErr()) return parsed;
    const content = parsed.unwrap();
    if (sameContent(content, this.state.content)) return Ok(undefined);
    const complete = this.isPublished ? checkComplete(content) : Ok(undefined);
    if (complete.isErr()) return complete;
    this.update({ content }, COURSE_UPDATED, ctx);
    return Ok(undefined);
  }

  /** The customers see it. Changes nothing in one they already see. */
  publish(ctx: DomainContext): Result<void, InvalidCourseError | CourseArchivedError> {
    if (this.state.status === CourseStatus.ARCHIVED) return Err(new CourseArchivedError());
    if (this.isPublished) return Ok(undefined);
    const complete = checkComplete(this.state.content);
    if (complete.isErr()) return complete;
    this.update({ status: CourseStatus.PUBLISHED }, COURSE_PUBLISHED, ctx);
    return Ok(undefined);
  }

  /** The customers stop seeing it. Whoever finished it, finished it. */
  archive(ctx: DomainContext): Result<void, CourseArchivedError> {
    if (this.state.status === CourseStatus.ARCHIVED) return Err(new CourseArchivedError());
    this.update({ status: CourseStatus.ARCHIVED }, COURSE_ARCHIVED, ctx);
    return Ok(undefined);
  }

  /** It comes back as a draft, never straight to the customers. */
  restore(ctx: DomainContext): Result<void, CourseNotArchivedError> {
    if (this.state.status !== CourseStatus.ARCHIVED) return Err(new CourseNotArchivedError());
    this.update({ status: CourseStatus.DRAFT }, COURSE_RESTORED, ctx);
    return Ok(undefined);
  }

  toSnapshot(): CourseSnapshot {
    return copyOf({ ...this.state, version: this.version });
  }

  private update(next: Partial<Pick<CourseSnapshot, 'status' | 'content'>>, type: string, ctx: DomainContext): void {
    this.state = { ...this.state, ...next, updatedAt: ctx.now, updatedBy: agentOf(ctx) };
    this.emit(type, ctx);
  }

  private emit(type: string, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'Course', id: this.id, productId: this.state.productId }, { courseId: this.id, productId: this.state.productId }, ctx));
  }
}
