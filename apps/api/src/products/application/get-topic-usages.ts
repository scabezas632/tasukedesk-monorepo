import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TopicNotFoundError } from '../domain/topic.errors.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import type { DeleteTopicReferences } from './delete-topic.js';
import { aliasesOfTopic } from './group-alias-cascade.js';
import type { TopicGroupAliasReference } from './group-alias-cascade.js';
import { loadTreeOfTopic } from './load-topic-tree.js';
import type { TopicAutomationRuleReference } from './ports/topic-automation-rule-references.js';
import type { TopicCannedResponseReference } from './ports/topic-canned-response-references.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

/** The most tickets the usages count: past it the answer only says "at least this many", which is all a delete needs (any one blocks it). */
export const TOPIC_USAGE_TICKET_LIMIT = 1000;

export interface GetTopicUsagesQuery {
  readonly actor: ActorRef;
  readonly topicId: string;
}

export interface TopicUsages {
  readonly topicId: string;
  readonly productId: string;
  /** Tickets that have the topic today, any state: they block a delete. `count` stops at `TOPIC_USAGE_TICKET_LIMIT`; `capped` says there are more. */
  readonly tickets: { readonly count: number; readonly capped: boolean };
  /** Its children, archived ones included: they block a delete. In the order they were added. */
  readonly children: readonly { readonly id: string; readonly name: string; readonly archived: boolean }[];
  /** What a delete cleans: the shared quick replies that name it (personal ones counted below), the automation rules that name it (paused by the delete) and the survey's excluded topics. */
  readonly cannedResponses: readonly TopicCannedResponseReference[];
  /** The personal quick replies of any agent that name it: only how many, since nobody but the owner sees one (ADR-0080), not even the PRODUCT_ADMIN. */
  readonly personalCannedResponses: number;
  /** ADR-0170 §1: how many articles of the academy name it, whatever their state. */
  readonly articles: number;
  readonly automationRules: readonly TopicAutomationRuleReference[];
  readonly excludedFromSatisfactionSurvey: boolean;
  /** ADR-0116 §10: the aliases of the product groups that point at it, which a delete removes (and pauses the rules that name them). */
  readonly groupAliases: readonly TopicGroupAliasReference[];
}

export type GetTopicUsagesError = ProductAdministrationNotAllowedError | TopicNotFoundError;

/**
 * ADR-0115 §2: where a topic is used, for the delete dialog: the tickets and children that block a delete, and the configuration a delete would clean. The PRODUCT_ADMIN
 * of the topic's product, like deleting it (quick-reply titles and rule names are configuration). Reads the other contexts through the ports `DeleteTopic` cleans with.
 */
export class GetTopicUsages {
  constructor(
    private readonly trees: TopicTreeRepository,
    private readonly products: ProductRepository,
    private readonly references: DeleteTopicReferences,
    private readonly policy: ProductConfigurationPolicy,
  ) {}

  async execute(query: GetTopicUsagesQuery): Promise<Result<TopicUsages, GetTopicUsagesError>> {
    const loaded = await loadTreeOfTopic(this.trees, query.topicId);
    if (loaded.isErr()) return loaded;
    const { tree, topicId } = loaded.unwrap();
    const { productId } = tree;
    const allowed = this.policy.check(query.actor, productId); // the product comes from the topic, so the topic is read first
    if (allowed.isErr()) return allowed;
    const groupAliases = await aliasesOfTopic(this.references.groups, topicId); // read once: the rules listed name exactly the aliases listed
    const [count, cannedResponses, personalCannedResponses, articles, automationRules, product] = await Promise.all([
      this.references.tickets.countWithTopic(productId, topicId, TOPIC_USAGE_TICKET_LIMIT + 1),
      this.references.cannedResponses.listNaming(productId, topicId),
      this.references.cannedResponses.countPersonalNaming(productId, topicId),
      this.references.articles.countNaming(productId, topicId),
      this.rulesNaming(productId, topicId, groupAliases.map((alias) => alias.aliasId)),
      this.products.findById(productId),
    ]);
    return Ok({
      topicId,
      productId,
      tickets: { count: Math.min(count, TOPIC_USAGE_TICKET_LIMIT), capped: count > TOPIC_USAGE_TICKET_LIMIT },
      children: tree.topics().filter((t) => t.parentTopicId === topicId).map((t) => ({ id: t.id, name: t.name, archived: t.archived })),
      cannedResponses,
      personalCannedResponses,
      articles,
      automationRules,
      excludedFromSatisfactionSurvey: product.isSome() && product.unwrap().satisfactionSurvey.excludedTopicIds.includes(topicId),
      groupAliases,
    });
  }

  /**
   * The rules a delete pauses: those that name the topic, and those that name one of its aliases (`aliasIds`, ADR-0116 §14), which lose an `ALIAS` condition and so
   * count as rules by condition. Each rule once.
   */
  private async rulesNaming(productId: string, topicId: string, aliasIds: readonly string[]): Promise<TopicAutomationRuleReference[]> {
    const [byTopic, byAlias] = await Promise.all([this.references.automationRules.listNaming(productId, topicId), this.references.automationRules.listNamingAliases(productId, aliasIds)]);
    const aliased = new Set(byAlias.map((rule) => rule.id));
    const known = new Set(byTopic.map((rule) => rule.id));
    return [
      ...byTopic.map((rule) => (aliased.has(rule.id) ? { ...rule, byCondition: true } : rule)),
      ...byAlias.filter((rule) => !known.has(rule.id)).map((rule) => ({ ...rule, byCondition: true, byAction: false })),
    ];
  }
}
