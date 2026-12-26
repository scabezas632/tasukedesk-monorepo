import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import type { Article, ArticleLanguage } from '../domain/article.js';
import type { CertifyingAcademy } from '../domain/earned-certificates.js';
import { ExamRequiredError } from '../domain/exam.errors.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import { LearningPathNotFoundError } from '../domain/learning-path.errors.js';
import type { LearningPathRepository, PublishedPath } from '../domain/learning-path.repository.js';
import type { LearningPath, LearningPathContent } from '../domain/learning-path.js';
import { completionOf, NO_PROGRESS, takesThePlace, walkOf } from '../domain/learning-progress.js';
import type { CompletionState, LearningProgress, PathWalk } from '../domain/learning-progress.js';
import { readIn, readPathIn } from '../domain/reading-language.js';
import { byTitle } from '../domain/topic-shelves.js';
import { offerOf, readableBy } from './customer-articles.js';
import type { OfferedArticle } from './customer-articles.js';
import { certificateLookOf, givesCertificate } from './given-certificate.js';
import type { CertificateLook } from './given-certificate.js';
import { askedExamOf, offerOfExam } from './offered-exam.js';
import type { OfferedExam } from './offered-exam.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeReaderDirectory } from './ports/knowledge-reader.directory.js';
import type { CompletedArticle, LearningProgressStore, PathToFinish } from './ports/learning-progress.store.js';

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
  /** The one those two are in: the original when the path does not say them in that of the customer (ADR-0172 §5). */
  readonly language: ArticleLanguage;
  readonly articleCount: number;
  /** The one it ends with; `null` when it has none. */
  readonly exam: OfferedExam | null;
  /** Whether finishing it gives a certificate (§7). */
  readonly givesCertificate: boolean;
}

/** What the customer is in the middle of goes first, and what they finished last. */
const stageOf = ({ completedCount, finishedAt, exam }: Pick<OfferedPath, 'completedCount' | 'finishedAt' | 'exam'>): number => (finishedAt !== null ? 2 : completedCount > 0 || (exam !== null && exam.passedAt !== null) ? 0 : 1);

/** ADR-0170 §5: the paths with something to read, by how far the customer is and then by title. `current`: the one they go on with, whole; `null` when they finished them all. */
export function offeredPaths({ paths, articles, exams, names }: Omit<CertifyingAcademy, 'certifying'>, progress: LearningProgress): { readonly paths: readonly OfferedPath[]; readonly current: CurrentPath | null } {
  const readable = new Map([...articles.values()].flat().map((article) => [article.id, article]));
  const walked = paths
    .flatMap((path) => {
      const exam = exams.get(path.id);
      const walk = walkOf({ ...path, asksForExam: exam !== undefined }, readable, progress);
      if (walk === null) return [];
      const { id, title, description, language, certificate, productId } = path;
      const offered = { id, title, description, language, completedCount: walk.completedCount, finishedAt: walk.finishedAt, exam: offerOfExam(exam, progress), givesCertificate: certificate && names.has(productId) };
      return [{ offered, productId, read: walk.articles }];
    })
    .sort((a, b) => stageOf(a.offered) - stageOf(b.offered) || byTitle(a.offered, b.offered));
  const next = walked.find(({ offered }) => offered.finishedAt === null);
  return {
    paths: walked.map(({ offered, read }) => ({ ...offered, articleCount: read.length })),
    current: next === undefined ? null : { ...next.offered, productId: next.productId, articles: next.read.map(inAcademy(progress)) },
  };
}

export interface CustomerPathsDeps {
  readonly articles: Pick<ArticleRepository, 'findById' | 'listPublished'>;
  readonly paths: Pick<LearningPathRepository, 'findById' | 'listPublished'>;
  readonly exams: Pick<ExamRepository, 'findById' | 'askedOfPaths'>;
  readonly progress: Pick<LearningProgressStore, 'of' | 'complete' | 'finish'>;
  readonly customers: Pick<KnowledgeCustomerSource, 'reads'>;
}

interface WalkedPath extends Omit<OfferedPath, 'articleCount'> {
  /** In the order of the path, which guides and does not block. */
  readonly articles: readonly AcademyArticle[];
}

/** The path to go on with, and the product it is of, which says how its certificate looks. */
export interface CurrentPath extends WalkedPath {
  readonly productId: string;
}

export interface CustomerPathView extends WalkedPath {
  /** How the certificate it gives looks (ADR-0170 §7); `null` when it gives none. */
  readonly certificateLook: CertificateLook | null;
}

/** The path, while it is published in a product the customer reads and has something to read; with all they read in that product, in their language (ADR-0172 §2). */
export async function readablePath(
  { articles, paths, customers }: Pick<CustomerPathsDeps, 'articles' | 'paths' | 'customers'>,
  actor: ActorRef,
  pathId: string,
  language?: ArticleLanguage,
): Promise<Option<{ readonly path: LearningPath; readonly content: LearningPathContent; readonly readable: ReadonlyMap<string, SuggestableArticle> }>> {
  const found = await paths.findById(pathId);
  if (found.isNone()) return None;
  const path = found.unwrap();
  if (!path.isPublished || !(await customers.reads(actor, path.productId))) return None;
  const readable = new Map((await articles.listPublished(path.productId)).map((article) => [article.id, readIn(article, language)]));
  return path.articleIds.some((id) => readable.has(id)) ? Some({ path, content: readPathIn(path.toSnapshot().content, language), readable }) : None;
}

/** ADR-0170 §5: a path the customer opens. One they do not read, or with nothing to read, is the same not found. */
export class GetCustomerPath {
  constructor(
    private readonly deps: Omit<CustomerPathsDeps, 'progress'> & {
      readonly progress: Pick<LearningProgressStore, 'of'>;
      readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames' | 'of'>;
      readonly appearances: KnowledgeAppearanceDirectory;
    },
  ) {}

  async execute({ actor, pathId, language }: { readonly actor: ActorRef; readonly pathId: string; readonly language?: ArticleLanguage | undefined }): Promise<Result<CustomerPathView, LearningPathNotFoundError>> {
    const found = await readablePath(this.deps, actor, pathId, language);
    if (found.isNone()) return Err(new LearningPathNotFoundError());
    const { path: { id, productId }, content, readable } = found.unwrap();
    const { title, description, articleIds, certificate } = content;
    const [exam, progress, gives] = await Promise.all([askedExamOf(this.deps.exams, id), progressOf(this.deps.progress, actor, [productId]), givesCertificate(this.deps.settings, productId, certificate)]);
    const walk = walkOf({ id, articleIds, asksForExam: exam !== undefined }, readable, progress);
    if (walk === null) return Err(new LearningPathNotFoundError());
    const certificateLook = await certificateLookOf(this.deps, productId, gives);
    return Ok({ id, title, description, language: content.language, completedCount: walk.completedCount, finishedAt: walk.finishedAt, exam: offerOfExam(exam, progress), givesCertificate: gives, certificateLook, articles: walk.articles.map(inAcademy(progress)) });
  }
}

/** What it takes to finish each of these paths as they are now: every article that the customers read of it, and its exam if it asks for one. */
export async function endingsOf(
  { articles, exams }: { readonly articles: Pick<ArticleRepository, 'listPublished'>; readonly exams: Pick<ExamRepository, 'askedOfPaths'> },
  paths: readonly PublishedPath[],
  productId: string,
): Promise<ReadonlyArray<Pick<PathToFinish, 'productId' | 'pathId' | 'articleIds' | 'examId'>>> {
  if (paths.length === 0) return [];
  const [published, asked] = await Promise.all([articles.listPublished(productId), exams.askedOfPaths([productId])]);
  const readable = new Set(published.map(({ id }) => id));
  return paths.map((path) => ({ productId, pathId: path.id, articleIds: path.articleIds.filter((id) => readable.has(id)), examId: asked.get(path.id)?.id }));
}

export interface CompleteArticleCommand {
  readonly actor: ActorRef;
  readonly articleId: string;
  /** Which publication of it they had open. */
  readonly number: number;
  /** The language they read in: what they had open was in it, or in the original one while it is not published so. */
  readonly language?: ArticleLanguage | undefined;
}

/**
 * ADR-0172 §5: what they read of an article, which completes it in every language: the publication they had open, never one after what is published now, in the language it really was.
 * `insteadOf`: the completion it takes the place of, though its number is a later one.
 */
export function readingOf(article: Article, { number, language }: Pick<CompleteArticleCommand, 'number' | 'language'>, { articles }: LearningProgress): Pick<CompletedArticle, 'number' | 'language' | 'insteadOf'> | undefined {
  const published = article.publishedIn(language);
  if (published === null) return undefined;
  const [read, had] = [{ number: Math.min(number, published.number), language: published.content.language }, articles.get(article.id)];
  return { ...read, insteadOf: had !== undefined && takesThePlace(article.completable, read, had) ? had.number : undefined };
}

/**
 * ADR-0170 §5: the customer completed an article, once for every path that has it, and finishes the ones where nothing is left. What they could not read is the same not found as reading it.
 * The product knows them before anything is kept of them (§10). Said again it is the same, and it settles what a first time that stopped halfway left undone. An article that asks for an exam is
 * completed by passing it (§6); whoever had completed it before says so as always.
 */
export class CompleteArticle {
  constructor(private readonly deps: CustomerPathsDeps & { readonly readers: KnowledgeReaderDirectory; readonly clock: Clock; readonly ids: IdGenerator }) {}

  async execute({ actor, articleId, ...open }: CompleteArticleCommand): Promise<Result<CompletionState, ArticleNotFoundError | ExamRequiredError>> {
    const found = await readableBy(this.deps, actor, articleId);
    if (actor.type !== 'CONTACT' || found.isNone()) return Err(new ArticleNotFoundError());
    const [article, { contactId }, at] = [found.unwrap(), actor, this.deps.clock.now()];
    const { id, productId } = article;
    const [exam, did] = await Promise.all([askedExamOf(this.deps.exams, id), this.deps.progress.of(contactId, [productId])]);
    const read = readingOf(article, open, did);
    if (read === undefined) return Err(new ArticleNotFoundError());
    if (exam !== undefined && !did.articles.has(id)) return Err(new ExamRequiredError());
    await this.deps.readers.markKnownIn(contactId, productId);
    await this.deps.progress.complete({ id: this.deps.ids.next(), contactId, productId, articleId: id, ...read, at });
    const paths = (await this.deps.paths.listPublished([productId])).filter(({ articleIds }) => articleIds.includes(id));
    for (const ending of await endingsOf(this.deps, paths, productId)) await this.deps.progress.finish({ ...ending, contactId, at });
    return Ok(completionOf(article.completable, await this.deps.progress.of(contactId, [productId])) ?? { completedAt: at, updated: false });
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
 * ADR-0170 §5: a path lost an article, because an editor took it out or it was archived, or its exam was turned off. Whoever had done all the rest finished it, and what is added later is not
 * asked of them. It reads the path as it is now, so said late or again it leaves the same.
 */
export class SettleLearningPaths {
  constructor(private readonly deps: Pick<CustomerPathsDeps, 'articles' | 'paths' | 'exams' | 'progress'>) {}

  async execute({ productId, pathId, articleId, at }: ChangedPath): Promise<void> {
    const paths = (await this.deps.paths.listPublished([productId])).filter(({ id, articleIds }) => id === pathId || (articleId !== undefined && articleIds.includes(articleId)));
    for (const ending of await endingsOf(this.deps, paths, productId)) await this.deps.progress.finish({ ...ending, at });
  }
}
