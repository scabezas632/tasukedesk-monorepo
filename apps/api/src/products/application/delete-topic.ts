import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CustomerIssuerTakenError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { TopicHasTicketsError } from '../domain/topic.errors.js';
import type { TopicHasChildrenError, TopicNotFoundError } from '../domain/topic.errors.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import { forgetRulesOfAliases, removeAliasesOfTopic } from './group-alias-cascade.js';
import { loadTreeOfTopic } from './load-topic-tree.js';
import type { TopicArticleReferences } from './ports/topic-article-references.js';
import type { TopicAutomationRuleReferences } from './ports/topic-automation-rule-references.js';
import type { TopicCannedResponseReferences } from './ports/topic-canned-response-references.js';
import type { TopicTicketUsageReader } from './ports/topic-ticket-usage.reader.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { RemovedAliases } from './product-group-administration.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface DeleteTopicCommand {
  readonly actor: ActorRef;
  readonly topicId: string;
  readonly correlationId?: string;
}

export type DeleteTopicError =
  | ProductAdministrationNotAllowedError
  | TopicNotFoundError
  | TopicHasChildrenError
  | TopicHasTicketsError
  | ConcurrencyError
  | ProductPrefixTakenError
  | CustomerIssuerTakenError;

/** What `DeleteTopic` reads and cleans in the other contexts, through ports they implement, and in this context's product groups (their aliases). */
export interface DeleteTopicReferences {
  readonly tickets: TopicTicketUsageReader;
  readonly cannedResponses: TopicCannedResponseReferences;
  readonly articles: TopicArticleReferences;
  readonly automationRules: TopicAutomationRuleReferences;
  readonly groups: ProductGroupRepository;
}

/**
 * ADR-0115 §2: the PRODUCT_ADMIN of the topic's product deletes a topic, active or archived, that no ticket has (any state) and that has no children (archived ones
 * included). In ONE unit of work, so a reference is never left behind: the topic leaves its tree, the survey's excluded topics, the quick replies and the articles (ADR-0170 §1) that name it,
 * the automation rules that name it (paused) and the aliases of the product groups that point at it (ADR-0116 §10; their ids are answered), with the rules that
 * name those aliases (paused, §14). The ticket check runs in that same unit of work. A conflict on any of them retries the whole attempt.
 */
export class DeleteTopic {
  constructor(
    private readonly trees: TopicTreeRepository,
    private readonly products: ProductRepository,
    private readonly references: DeleteTopicReferences,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: DeleteTopicCommand): Promise<Result<RemovedAliases, DeleteTopicError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() => this.unitOfWork.run(async (): Promise<Result<RemovedAliases, DeleteTopicError>> => {
      const loaded = await loadTreeOfTopic(this.trees, command.topicId);
      if (loaded.isErr()) return loaded;
      const { tree, topicId } = loaded.unwrap();
      const { productId } = tree;
      const allowed = this.policy.check(command.actor, productId); // the product comes from the topic, so the topic is read first
      if (allowed.isErr()) return allowed;
      const deleted = tree.deleteTopic(topicId, ctx);
      if (deleted.isErr()) return deleted;
      if ((await this.references.tickets.countWithTopic(productId, topicId, 1)) > 0) return Err(new TopicHasTicketsError());
      const saved = await this.trees.save(tree);
      if (saved.isErr()) return saved;
      const survey = await this.forgetInSurvey(productId, topicId, ctx);
      if (survey.isErr()) return survey;
      const replies = await this.references.cannedResponses.forget(productId, topicId, ctx);
      if (replies.isErr()) return replies;
      const articles = await this.references.articles.forget(productId, topicId, ctx);
      if (articles.isErr()) return articles;
      const rules = await this.references.automationRules.forget(productId, topicId, ctx);
      if (rules.isErr()) return rules;
      const aliases = await removeAliasesOfTopic(this.references.groups, topicId, ctx);
      if (aliases.isErr()) return aliases;
      const { removedAliasIds } = aliases.unwrap(); // every alias of the topic points at the topic's product
      return forgetRulesOfAliases(this.references.automationRules, removedAliasIds.map((id) => ({ id, productId })), ctx);
    }));
  }

  private async forgetInSurvey(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, DeleteTopicError>> {
    const found = await this.products.findById(productId);
    if (found.isNone()) return Ok(undefined); // a tree without its product is not this use case's to repair
    const product = found.unwrap();
    product.forgetSurveyExcludedTopic(topicId, ctx);
    return product.peekEvents().length === 0 ? Ok(undefined) : this.products.save(product);
  }
}
