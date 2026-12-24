import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleListRow, ArticleRepository, ArticleVersionRepository } from '../domain/article.repository.js';
import type { ArticleContent, ArticleLanguage, ArticleSnapshot, ArticleStatus, PublishedArticle } from '../domain/article.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { loadArticle } from './load-article.js';
import type { ArticleAccessError } from './load-article.js';
import type { KnowledgeAgentNames } from './ports/knowledge-agent-names.js';
import type { KnowledgeTopic, KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';

export interface ArticleReadingDeps {
  readonly articles: ArticleRepository;
  readonly versions: ArticleVersionRepository;
  readonly topics: KnowledgeTopicDirectory;
  readonly names: KnowledgeAgentNames;
  readonly policy: KnowledgeAccessPolicy;
}

/** Somebody of the team, by name. */
export interface ArticlePerson {
  readonly agentId: string;
  readonly displayName: string;
}

export interface ArticleListItem {
  readonly id: string;
  readonly status: ArticleStatus;
  /** Of the draft when the caller writes and there is one, else of what is published. The topics and the language too. */
  readonly title: string;
  readonly topicIds: readonly string[];
  readonly language: ArticleLanguage;
  /** There is something written that the customers do not read. Always `false` for whoever only reads. */
  readonly hasDraft: boolean;
  readonly publishedAt: Date | null;
  readonly updatedAt: Date;
  /** `null` when nobody of the organization is known to have done it. */
  readonly updatedBy: ArticlePerson | null;
}

export type PublishedArticleView = Omit<PublishedArticle, 'publishedBy'> & { readonly publishedBy: ArticlePerson | null };

export interface ArticleView {
  readonly id: string;
  readonly productId: string;
  readonly version: number;
  readonly status: ArticleStatus;
  readonly draft: ArticleContent | null;
  readonly published: PublishedArticleView | null;
  readonly updatedAt: Date;
  readonly updatedBy: ArticlePerson | null;
}

export interface ArticleVersionListItem {
  readonly number: number;
  readonly title: string;
  readonly publishedAt: Date;
  readonly publishedBy: ArticlePerson | null;
}

type PersonOf = (agentId: string | null) => ArticlePerson | null;

async function peopleOf(names: KnowledgeAgentNames, agentIds: ReadonlyArray<string | null | undefined>): Promise<PersonOf> {
  const wanted = [...new Set(agentIds.filter((id): id is string => typeof id === 'string'))];
  const known = wanted.length === 0 ? new Map<string, string>() : await names.displayNamesOf(wanted);
  return (agentId) => {
    const displayName = agentId === null ? undefined : known.get(agentId);
    return agentId === null || displayName === undefined ? null : { agentId, displayName };
  };
}

/** What whoever only reads is told of a published article: nothing says that somebody is changing it (ADR-0170 §2). */
const asPublished = <T extends Pick<ArticleSnapshot, 'updatedAt' | 'updatedBy'> & { readonly draft: unknown; readonly published: Pick<PublishedArticle, 'publishedAt' | 'publishedBy'> | null }>(row: T): T =>
  row.published === null ? row : { ...row, draft: null, updatedAt: row.published.publishedAt, updatedBy: row.published.publishedBy };

/** ADR-0170 §9: the articles of a product, the last changed first. Those who write see all of them; whoever only reads, the published ones as the customers read them. */
export class ListArticles {
  constructor(private readonly deps: Pick<ArticleReadingDeps, 'articles' | 'names' | 'policy'>) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<readonly ArticleListItem[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'READER')) return Err(new ArticleNotAllowedError());
    const all = await this.deps.articles.listByProduct(productId);
    const rows = this.deps.policy.allows(query.actor, productId, 'AUTHOR') ? all : all.filter((row) => row.published !== null).map(asPublished).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    const personOf = await peopleOf(this.deps.names, rows.map((row) => row.updatedBy));
    return Ok(rows.flatMap((row) => itemOf(row, personOf)));
  }
}

function itemOf(row: ArticleListRow, personOf: PersonOf): ArticleListItem[] {
  const head = row.draft ?? row.published?.content;
  if (head === undefined) return []; // an article always has one of the two
  return [
    {
      id: row.id,
      status: row.status,
      title: head.title,
      topicIds: head.topicIds,
      language: head.language,
      hasDraft: row.draft !== null,
      publishedAt: row.published?.publishedAt ?? null,
      updatedAt: row.updatedAt,
      updatedBy: personOf(row.updatedBy),
    },
  ];
}

export class GetArticle {
  constructor(private readonly deps: Pick<ArticleReadingDeps, 'articles' | 'names' | 'policy'>) {}

  async execute(query: { readonly actor: ActorRef; readonly articleId: string }): Promise<Result<ArticleView, ArticleAccessError>> {
    const loaded = await loadArticle(this.deps, query.actor, query.articleId, 'READER');
    if (loaded.isErr()) return loaded;
    const snapshot = loaded.unwrap().toSnapshot();
    // The version moves with every saved draft: whoever only reads is given the number of the publication, and names no version in any change.
    const { id, productId, version, status, draft, published, updatedAt, updatedBy } = this.deps.policy.allows(query.actor, snapshot.productId, 'AUTHOR')
      ? snapshot
      : asPublished({ ...snapshot, version: snapshot.published?.number ?? 0 });
    const personOf = await peopleOf(this.deps.names, [updatedBy, published?.publishedBy]);
    return Ok({ id, productId, version, status, draft, published: published === null ? null : { ...published, publishedBy: personOf(published.publishedBy) }, updatedAt, updatedBy: personOf(updatedBy) });
  }
}

/** ADR-0170 §1: every version that was published, the last one first, for those who write. */
export class ListArticleVersions {
  constructor(private readonly deps: ArticleReadingDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly articleId: string }): Promise<Result<readonly ArticleVersionListItem[], ArticleAccessError>> {
    const loaded = await loadArticle(this.deps, query.actor, query.articleId, 'AUTHOR');
    if (loaded.isErr()) return loaded;
    const versions = await this.deps.versions.listOf(loaded.unwrap().id);
    const personOf = await peopleOf(this.deps.names, versions.map((version) => version.publishedBy));
    return Ok(versions.map(({ number, content, publishedAt, publishedBy }) => ({ number, title: content.title, publishedAt, publishedBy: personOf(publishedBy) })));
  }
}

export class GetArticleVersion {
  constructor(private readonly deps: ArticleReadingDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly articleId: string; readonly number: number }): Promise<Result<PublishedArticleView, ArticleAccessError>> {
    const loaded = await loadArticle(this.deps, query.actor, query.articleId, 'AUTHOR');
    if (loaded.isErr()) return loaded;
    const found = await this.deps.versions.find(loaded.unwrap().id, query.number);
    if (found.isNone()) return Err(new ArticleNotFoundError());
    const { number, content, publishedAt, publishedBy } = found.unwrap();
    return Ok({ number, content, publishedAt, publishedBy: (await peopleOf(this.deps.names, [publishedBy]))(publishedBy) });
  }
}

/** ADR-0170 §9: the topics of a product for anybody who opens it in Dojo. Whoever has no role in Desk reads them only here: the configuration of the product stays Desk's. */
export class ListKnowledgeTopics {
  constructor(private readonly deps: Pick<ArticleReadingDeps, 'topics' | 'policy'>) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<readonly KnowledgeTopic[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'READER')) return Err(new ArticleNotAllowedError());
    return Ok(await this.deps.topics.topicsOf(productId));
  }
}
