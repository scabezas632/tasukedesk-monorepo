import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { ArticlePerson } from './article-reading.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { loadArticle } from './load-article.js';
import type { ArticleAccessError } from './load-article.js';
import type { ArticleEditingStore } from './ports/article-editing.store.js';
import type { KnowledgeAgentNames } from './ports/knowledge-agent-names.js';

/** How long somebody counts as editing after they last said so. The panel says it every 20 seconds, so one lost request does not hide them. */
export const ARTICLE_EDITING_SECONDS = 60;

export interface ArticleEditingDeps {
  readonly articles: ArticleRepository;
  readonly editing: ArticleEditingStore;
  readonly names: KnowledgeAgentNames;
  readonly policy: KnowledgeAccessPolicy;
  readonly clock: Clock;
}

export interface ArticleEditingCommand {
  readonly actor: ActorRef;
  readonly articleId: string;
}

export interface AnnounceArticleEditingCommand extends ArticleEditingCommand {
  /** The language they write in; absent, the original. Who edits another one is not in the way (ADR-0172 §4). */
  readonly language?: ArticleLanguage | undefined;
}

/** ADR-0170 §1: the caller has the article open to edit it, and learns who else does («Ana está editando este artículo»). It blocks nobody: the version decides who saves. */
export class AnnounceArticleEditing {
  constructor(private readonly deps: ArticleEditingDeps) {}

  async execute(command: AnnounceArticleEditingCommand): Promise<Result<readonly ArticlePerson[], ArticleAccessError>> {
    const { actor } = command;
    const loaded = await loadArticle(this.deps, actor, command.articleId, 'AUTHOR');
    if (loaded.isErr()) return loaded;
    if (actor.type !== 'AGENT') return Err(new ArticleNotAllowedError()); // the policy lets agents only through
    const { id: articleId, productId, language: original } = loaded.unwrap();
    const language = command.language === undefined || command.language === original ? null : command.language;
    const now = this.deps.clock.now();
    await this.deps.editing.mark({ articleId, productId, agentId: actor.agentId, language, until: new Date(now.getTime() + ARTICLE_EDITING_SECONDS * 1000) });
    const others = (await this.deps.editing.editorsOf(articleId, language, now)).filter((agentId) => agentId !== actor.agentId);
    const names = others.length === 0 ? new Map<string, string>() : await this.deps.names.displayNamesOf(others);
    return Ok(others.flatMap((agentId) => (names.has(agentId) ? [{ agentId, displayName: names.get(agentId) as string }] : [])));
  }
}

export class LeaveArticleEditing {
  constructor(private readonly deps: Pick<ArticleEditingDeps, 'articles' | 'editing' | 'policy'>) {}

  async execute(command: ArticleEditingCommand): Promise<Result<void, ArticleAccessError>> {
    const loaded = await loadArticle(this.deps, command.actor, command.articleId, 'AUTHOR');
    if (loaded.isErr()) return loaded;
    if (command.actor.type === 'AGENT') await this.deps.editing.clear(loaded.unwrap().id, command.actor.agentId);
    return Ok(undefined);
  }
}
