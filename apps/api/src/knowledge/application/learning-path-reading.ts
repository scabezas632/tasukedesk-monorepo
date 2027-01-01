import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { LearningPathNotFoundError } from '../domain/learning-path.errors.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import type { LearningPathContent, LearningPathStatus } from '../domain/learning-path.js';
import { languagesOfCourse } from '../domain/reading-language.js';
import { peopleOf } from './article-reading.js';
import type { ArticlePerson } from './article-reading.js';
import { completerPage } from './course-reading.js';
import type { CompleterPage, CompletersDeps } from './course-reading.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { loadLearningPath } from './learning-path-writing.js';
import type { KnowledgeAgentNames } from './ports/knowledge-agent-names.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

export interface LearningPathListItem {
  readonly id: string;
  readonly status: LearningPathStatus;
  readonly title: string;
  readonly languages: readonly ArticleLanguage[];
  /** In its order, those the customers do not see now included. */
  readonly courseIds: readonly string[];
  readonly certificate: boolean;
  /** How many people finished it. */
  readonly finishers: number;
  readonly updatedAt: Date;
  readonly updatedBy: ArticlePerson | null;
}

/** ADR-0177 §3: the paths of a product for its editors, archived ones included, the last changed first. */
export class ListLearningPaths {
  constructor(
    private readonly deps: {
      readonly learningPaths: Pick<LearningPathRepository, 'listByProduct'>;
      readonly progress: Pick<LearningProgressStore, 'finishersByLearningPath'>;
      readonly names: KnowledgeAgentNames;
      readonly policy: KnowledgeAccessPolicy;
    },
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<readonly LearningPathListItem[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    const [rows, finishers] = await Promise.all([this.deps.learningPaths.listByProduct(productId), this.deps.progress.finishersByLearningPath(productId)]);
    const personOf = await peopleOf(this.deps.names, rows.map(({ updatedBy }) => updatedBy));
    return Ok(
      rows.map(({ id, status, content, updatedAt, updatedBy }) => {
        const { title, courseIds, certificate } = content;
        return { id, status, title, languages: languagesOfCourse(content), courseIds, certificate, finishers: finishers.get(id) ?? 0, updatedAt, updatedBy: personOf(updatedBy) };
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
  constructor(private readonly deps: { readonly learningPaths: Pick<LearningPathRepository, 'findById'>; readonly names: KnowledgeAgentNames; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, learningPathId }: { readonly actor: ActorRef; readonly learningPathId: string }): Promise<Result<LearningPathView, LearningPathNotFoundError>> {
    const loaded = await loadLearningPath(this.deps, actor, learningPathId);
    if (loaded.isErr()) return loaded;
    const { id, productId, version, status, content, updatedAt, updatedBy } = loaded.unwrap().toSnapshot();
    const personOf = await peopleOf(this.deps.names, [updatedBy]);
    return Ok({ id, productId, version, status, ...content, updatedAt, updatedBy: personOf(updatedBy) });
  }
}

/** ADR-0170 §9: who finished a path, for the editors of its product. */
export class ListLearningPathCompleters {
  constructor(private readonly deps: CompletersDeps & { readonly learningPaths: Pick<LearningPathRepository, 'findById'>; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, learningPathId, ...page }: PageQuery & { readonly actor: ActorRef; readonly learningPathId: string }): Promise<Result<CompleterPage, LearningPathNotFoundError | InvalidListQueryError>> {
    const loaded = await loadLearningPath(this.deps, actor, learningPathId);
    if (loaded.isErr()) return loaded;
    const { id, productId } = loaded.unwrap();
    return completerPage(this.deps, actor, { kind: 'PATH', id, productId }, page);
  }
}
