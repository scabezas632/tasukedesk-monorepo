import { DEFAULT_PAGE_SIZE, pageBounds } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { LearningPathNotFoundError } from '../domain/learning-path.errors.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import type { LearningPathContent, LearningPathStatus } from '../domain/learning-path.js';
import { languagesOfPath } from '../domain/reading-language.js';
import { peopleOf } from './article-reading.js';
import type { ArticlePerson } from './article-reading.js';
import { issuedCertificateOf } from './certificate-annulment.js';
import type { IssuedCertificate } from './certificate-annulment.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { loadLearningPath } from './learning-path-writing.js';
import { loadArticle } from './load-article.js';
import type { ArticleAccessError } from './load-article.js';
import type { KnowledgeAgentNames } from './ports/knowledge-agent-names.js';
import type { KnowledgeReaderNames } from './ports/knowledge-reader-names.js';
import type { Completable, Completer, LearningProgressStore } from './ports/learning-progress.store.js';

export interface LearningPathListItem {
  readonly id: string;
  readonly status: LearningPathStatus;
  readonly title: string;
  /** Those the customers are told of it in, the one of its title first (ADR-0172 §5). */
  readonly languages: readonly ArticleLanguage[];
  /** In its order, those the customers do not read now included. */
  readonly articleIds: readonly string[];
  /** Whether finishing it gives a certificate (§7). */
  readonly certificate: boolean;
  /** Its exam, only while it is on (§6). */
  readonly exam: { readonly questionCount: number } | null;
  /** How many people finished it. */
  readonly finishers: number;
  readonly updatedAt: Date;
  readonly updatedBy: ArticlePerson | null;
}

/** ADR-0170 §5, §9: the paths of a product for its editors, archived ones included, the last changed first. */
export class ListLearningPaths {
  constructor(
    private readonly deps: {
      readonly paths: Pick<LearningPathRepository, 'listByProduct'>;
      readonly progress: Pick<LearningProgressStore, 'finishersByPath'>;
      readonly exams: Pick<ExamRepository, 'askedOfPaths'>;
      readonly names: KnowledgeAgentNames;
      readonly policy: KnowledgeAccessPolicy;
    },
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<readonly LearningPathListItem[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    const [rows, finishers, asked] = await Promise.all([this.deps.paths.listByProduct(productId), this.deps.progress.finishersByPath(productId), this.deps.exams.askedOfPaths([productId])]);
    const personOf = await peopleOf(this.deps.names, rows.map(({ updatedBy }) => updatedBy));
    return Ok(
      rows.map(({ id, status, content, updatedAt, updatedBy }) => {
        const { title, articleIds, certificate } = content;
        const exam = asked.get(id);
        return { id, status, title, languages: languagesOfPath(content), articleIds, certificate, exam: exam === undefined ? null : { questionCount: exam.questionCount }, finishers: finishers.get(id) ?? 0, updatedAt, updatedBy: personOf(updatedBy) };
      }),
    );
  }
}

export interface LearningPathView extends LearningPathContent {
  readonly id: string;
  readonly productId: string;
  readonly version: number;
  readonly status: LearningPathStatus;
  readonly updatedAt: Date;
  readonly updatedBy: ArticlePerson | null;
}

export class GetLearningPath {
  constructor(private readonly deps: { readonly paths: Pick<LearningPathRepository, 'findById'>; readonly names: KnowledgeAgentNames; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, pathId }: { readonly actor: ActorRef; readonly pathId: string }): Promise<Result<LearningPathView, LearningPathNotFoundError>> {
    const loaded = await loadLearningPath(this.deps, actor, pathId);
    if (loaded.isErr()) return loaded;
    const { id, productId, version, status, content, updatedAt, updatedBy } = loaded.unwrap().toSnapshot();
    const personOf = await peopleOf(this.deps.names, [updatedBy]);
    return Ok({ id, productId, version, status, ...content, updatedAt, updatedBy: personOf(updatedBy) });
  }
}

/** A person who completed an article or finished a path, as an editor is told. */
export interface CompleterView extends Completer {
  readonly name: string;
  readonly company: string | null;
  /** The one they were issued of it (§7); `null` while they never opened one. */
  readonly certificate: IssuedCertificate | null;
}

export interface CompleterPage {
  /** All of them, whatever the page. */
  readonly total: number;
  /** The last one first. A page may be shorter than what was asked, also when there is a next one: whoever the contacts do not name any more is counted and not told. */
  readonly people: readonly CompleterView[];
  readonly nextCursor: string | null;
}

const MAX_CURSOR_LENGTH = 200;
/** The last person of the page, as stored: the day and who. Opaque and unsigned like every cursor of the API: it chooses where to start, never what is seen. */
const encodeCursor = ({ completedAt, contactId }: Completer): string => Buffer.from(JSON.stringify([completedAt.getTime(), contactId])).toString('base64url');

/** `undefined` for anything `encodeCursor` did not make. */
function decodeCursor(text: string): Completer | undefined {
  if (text.length > MAX_CURSOR_LENGTH) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  const [at, id, ...rest] = Array.isArray(parsed) ? (parsed as unknown[]) : [];
  const contactId = typeof id === 'string' ? canonicalUuid(id) : undefined;
  const completedAt = new Date(typeof at === 'number' ? at : Number.NaN);
  return contactId === undefined || rest.length > 0 || Number.isNaN(completedAt.getTime()) ? undefined : { contactId, completedAt };
}

export interface CompletersDeps {
  readonly progress: Pick<LearningProgressStore, 'completersOf'>;
  readonly people: KnowledgeReaderNames;
  readonly certificates: Pick<CertificateRepository, 'ofPeople'>;
}

export async function completerPage({ progress, people, certificates }: CompletersDeps, what: Completable, { limit: asked, cursor }: PageQuery): Promise<Result<CompleterPage, InvalidListQueryError>> {
  const bounds = pageBounds({ limit: asked });
  if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
  const after = cursor === undefined ? undefined : decodeCursor(cursor);
  if (cursor !== undefined && after === undefined) return Err(new InvalidListQueryError('cursor'));
  const limit = asked ?? DEFAULT_PAGE_SIZE;
  const { total, completers } = await progress.completersOf(what, { limit: limit + 1, after });
  const shown = completers.slice(0, limit);
  const [contactIds, last] = [shown.map(({ contactId }) => contactId), shown.at(-1)];
  const [names, issued] = shown.length === 0 ? [new Map<string, never>(), new Map<string, never>()] : await Promise.all([people.namesOf(contactIds), certificates.ofPeople(what.id, contactIds)]);
  return Ok({
    total,
    people: shown.flatMap((completer) => {
      const [known, certificate] = [names.get(completer.contactId), issued.get(completer.contactId)];
      return known === undefined ? [] : [{ ...completer, ...known, certificate: certificate === undefined ? null : issuedCertificateOf(certificate) }];
    }),
    nextCursor: completers.length > limit && last !== undefined ? encodeCursor(last) : null,
  });
}

/** ADR-0170 §9: who completed an article, for the editors of its product. */
export class ListArticleCompleters {
  constructor(private readonly deps: CompletersDeps & { readonly articles: ArticleRepository; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, articleId, ...page }: PageQuery & { readonly actor: ActorRef; readonly articleId: string }): Promise<Result<CompleterPage, ArticleAccessError | InvalidListQueryError>> {
    const loaded = await loadArticle(this.deps, actor, articleId, 'EDITOR');
    if (loaded.isErr()) return loaded;
    const { id, productId } = loaded.unwrap();
    return completerPage(this.deps, { kind: 'ARTICLE', id, productId }, page);
  }
}

/** ADR-0170 §9: who finished a path, for the editors of its product. */
export class ListPathCompleters {
  constructor(private readonly deps: CompletersDeps & { readonly paths: Pick<LearningPathRepository, 'findById'>; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, pathId, ...page }: PageQuery & { readonly actor: ActorRef; readonly pathId: string }): Promise<Result<CompleterPage, LearningPathNotFoundError | InvalidListQueryError>> {
    const loaded = await loadLearningPath(this.deps, actor, pathId);
    if (loaded.isErr()) return loaded;
    const { id, productId } = loaded.unwrap();
    return completerPage(this.deps, { kind: 'PATH', id, productId }, page);
  }
}
