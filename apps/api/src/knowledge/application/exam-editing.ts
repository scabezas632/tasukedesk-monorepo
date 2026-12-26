import type { PageQuery } from '../../shared/application/page-query.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import { InvalidExamError } from '../domain/exam.errors.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import { Exam } from '../domain/exam.js';
import type { ExamContent, ExamKind, ExamQuestion, WrittenExam } from '../domain/exam.js';
import type { LearningPathNotFoundError } from '../domain/learning-path.errors.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { isOutdatedQuestion } from '../domain/question-translation.js';
import type { QuestionTranslation } from '../domain/question-translation.js';
import { peopleOf } from './article-reading.js';
import type { ArticlePerson } from './article-reading.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { completerPage } from './learning-path-reading.js';
import type { CompleterPage, CompletersDeps } from './learning-path-reading.js';
import { loadLearningPath } from './learning-path-writing.js';
import { loadArticle } from './load-article.js';
import type { ArticleAccessError } from './load-article.js';
import type { ExamAttemptStore } from './ports/exam-attempt.store.js';
import type { KnowledgeAgentNames } from './ports/knowledge-agent-names.js';

/** Which exam: that of an article, or that of a path. */
export interface ExamReference {
  readonly actor: ActorRef;
  readonly kind: ExamKind;
  /** The caller's text: that of the article or of the path. */
  readonly id: string;
}

interface ExamSubjectDeps {
  readonly articles: ArticleRepository;
  readonly paths: Pick<LearningPathRepository, 'findById'>;
  readonly policy: KnowledgeAccessPolicy;
}

/** What an exam is of, as its editors have it. */
interface ExamSubject {
  readonly id: string;
  readonly productId: string;
  readonly title: string;
  /** The original one: that of the words of the exam which are no translation (ADR-0172 §6). */
  readonly language: ArticleLanguage;
  /** Those of a path, in its order. None in an article: whoever misses a question reviews that one. */
  readonly articleIds: readonly string[];
}

/** For whoever puts together the exams of its product (ADR-0170 §9); anybody else gets what the article or the path answers them. */
async function loadSubject(deps: ExamSubjectDeps, { actor, kind, id }: ExamReference): Promise<Result<ExamSubject, ArticleAccessError | LearningPathNotFoundError>> {
  if (kind === 'ARTICLE') {
    const loaded = await loadArticle(deps, actor, id, 'EDITOR');
    if (loaded.isErr()) return loaded;
    const article = loaded.unwrap();
    const { published, draft } = article.toSnapshot();
    return Ok({ id: article.id, productId: article.productId, title: (published?.content ?? draft)?.title ?? '', language: article.language, articleIds: [] });
  }
  const loaded = await loadLearningPath(deps, actor, id);
  if (loaded.isErr()) return loaded;
  const { id: pathId, productId, content: { title, language, articleIds } } = loaded.unwrap().toSnapshot();
  return Ok({ id: pathId, productId, title, language, articleIds });
}

/** The exam as it is, or the one nobody wrote yet. */
async function examOf(exams: Pick<ExamRepository, 'findById'>, kind: ExamKind, { id, productId }: ExamSubject): Promise<Exam> {
  const found = await exams.findById(id);
  return found.isSome() ? found.unwrap() : Exam.initial({ kind, id, productId });
}

export interface ExamQuestionView extends Omit<ExamQuestion, 'translations'> {
  /** `outdated`: «Por actualizar», the question says something else since. */
  readonly translations: ReadonlyArray<Omit<QuestionTranslation, 'behind'> & { readonly outdated: boolean }>;
  readonly asked: number;
  readonly missed: number;
}

export interface ExamView extends Omit<ExamContent, 'questions'> {
  readonly id: string;
  readonly kind: ExamKind;
  readonly productId: string;
  /** That of its article or its path. */
  readonly title: string;
  /** The original one of its article or its path. */
  readonly language: ArticleLanguage;
  /** 0 while nobody wrote it. */
  readonly version: number;
  readonly number: number;
  /** Each with how many people were asked it as it is now, and how many of them missed it, in the attempts that are kept. */
  readonly questions: readonly ExamQuestionView[];
  /** Where a question may be reviewed: the articles of the path, in its order. */
  readonly articles: ReadonlyArray<{ readonly id: string; readonly title: string; readonly published: boolean }>;
  /** How many people took it, and how many of them passed. */
  readonly answered: number;
  readonly passed: number;
  readonly updatedAt: Date | null;
  readonly updatedBy: ArticlePerson | null;
}

/** ADR-0170 §6, §9, §10: the exam with what is right in it, and how it goes: people, never who. */
export class GetExam {
  constructor(private readonly deps: ExamSubjectDeps & { readonly exams: Pick<ExamRepository, 'findById'>; readonly attempts: Pick<ExamAttemptStore, 'resultsOf'>; readonly names: KnowledgeAgentNames }) {}

  async execute(reference: ExamReference): Promise<Result<ExamView, ArticleAccessError | LearningPathNotFoundError>> {
    const loaded = await loadSubject(this.deps, reference);
    if (loaded.isErr()) return loaded;
    const [subject, { kind }] = [loaded.unwrap(), reference];
    const exam = (await examOf(this.deps.exams, kind, subject)).toSnapshot();
    const [results, articles, personOf] = await Promise.all([this.deps.attempts.resultsOf(subject.id, exam.questions), this.articlesOf(subject), peopleOf(this.deps.names, [exam.updatedBy])]);
    return Ok({
      id: subject.id,
      kind,
      productId: subject.productId,
      title: subject.title,
      language: subject.language,
      version: exam.version,
      number: exam.number,
      enabled: exam.enabled,
      passMark: exam.passMark,
      attemptsPerDay: exam.attemptsPerDay,
      shuffled: exam.shuffled,
      certificate: exam.certificate,
      questions: exam.questions.map(({ id, kind: questionKind, text, options, answer, reviewArticleId, translations }) => ({
        id,
        kind: questionKind,
        text,
        options,
        answer,
        reviewArticleId,
        translations: translations.map(({ behind, ...translation }) => ({ ...translation, outdated: isOutdatedQuestion({ behind }) })),
        ...(results.questions.get(id) ?? { asked: 0, missed: 0 }),
      })),
      articles,
      answered: results.answered,
      passed: results.passed,
      updatedAt: exam.updatedAt,
      updatedBy: personOf(exam.updatedBy),
    });
  }

  private async articlesOf({ productId, articleIds }: ExamSubject): Promise<ExamView['articles']> {
    if (articleIds.length === 0) return [];
    const rows = new Map((await this.deps.articles.listByProduct(productId)).map((row) => [row.id, row]));
    return articleIds.flatMap((id) => {
      const row = rows.get(id);
      const title = (row?.published?.content ?? row?.draft)?.title;
      return title === undefined ? [] : [{ id, title, published: row?.status === 'PUBLISHED' }];
    });
  }
}

export interface SaveExamCommand extends ExamReference {
  /** The version the caller read, 0 while nobody wrote it. The exam changed since: 409, and nothing is written over what somebody else did. */
  readonly expectedVersion: number;
  readonly content: WrittenExam;
  readonly correlationId?: string | undefined;
}

export type SaveExamError = ArticleAccessError | LearningPathNotFoundError | InvalidExamError | ConcurrencyError;

/** ADR-0170 §6, §9: writes the whole exam. The customers of one that is on get it at once, so then each question of that of a path has to be reviewed in one of its articles. */
export class SaveExam {
  constructor(private readonly deps: ExamSubjectDeps & { readonly exams: Pick<ExamRepository, 'findById' | 'save'>; readonly unitOfWork: UnitOfWork; readonly contexts: DomainContextFactory }) {}

  execute({ expectedVersion, content, correlationId, ...reference }: SaveExamCommand): Promise<Result<{ readonly version: number }, SaveExamError>> {
    const ctx = this.deps.contexts.create({ actor: reference.actor, correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<{ readonly version: number }, SaveExamError>> => {
      const loaded = await loadSubject(this.deps, reference);
      if (loaded.isErr()) return loaded;
      const subject = loaded.unwrap();
      const exam = await examOf(this.deps.exams, reference.kind, subject);
      if (exam.version !== expectedVersion) return Err(new ConcurrencyError('Exam', exam.id));
      const inOriginal = content.questions.findIndex(({ translations }) => translations?.some(({ language }) => language === subject.language) === true);
      if (inOriginal >= 0) return Err(new InvalidExamError('questions', 'INVALID', inOriginal + 1));
      const changed = exam.change(content, ctx);
      if (changed.isErr()) return changed;
      const elsewhere = exam.enabled ? exam.toSnapshot().questions.findIndex(({ reviewArticleId }) => reviewArticleId !== null && !subject.articleIds.includes(reviewArticleId)) : -1;
      if (elsewhere >= 0) return Err(new InvalidExamError('questions', 'REVIEW', elsewhere + 1));
      if (exam.peekEvents().length === 0) return Ok({ version: exam.version });
      const written = await this.deps.exams.save(exam);
      return written.isErr() ? written : Ok({ version: exam.version + 1 });
    });
  }
}

/** ADR-0170 §9, «quién aprobó»: for the editors of its product. Whoever passed it once is here, whatever it asks now. */
export class ListExamPassers {
  constructor(private readonly deps: ExamSubjectDeps & CompletersDeps) {}

  async execute({ actor, kind, id, ...page }: ExamReference & PageQuery): Promise<Result<CompleterPage, ArticleAccessError | LearningPathNotFoundError | InvalidListQueryError>> {
    const loaded = await loadSubject(this.deps, { actor, kind, id });
    if (loaded.isErr()) return loaded;
    const subject = loaded.unwrap();
    return completerPage(this.deps, { kind: 'EXAM', id: subject.id, productId: subject.productId }, page);
  }
}
