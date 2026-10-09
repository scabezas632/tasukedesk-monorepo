import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { TopicHasActiveChildrenError, TopicNotFoundError } from '../domain/topic.errors.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { loadTreeOfTopic } from './load-topic-tree.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface ArchiveTopicCommand {
  readonly actor: ActorRef;
  readonly topicId: string;
  readonly correlationId?: string;
}

export type ArchiveTopicError = ProductAdministrationNotAllowedError | TopicNotFoundError | TopicHasActiveChildrenError | ConcurrencyError;

/** ADR-0017: PRODUCT_ADMIN of the topic's product archives it. Topics are never deleted (ADR-0020): tickets keep pointing at them. One with active children is refused (ADR-0042). */
export class ArchiveTopic {
  constructor(
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ArchiveTopicCommand): Promise<Result<void, ArchiveTopicError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() => this.unitOfWork.run(async (): Promise<Result<void, ArchiveTopicError>> => {
      const loaded = await loadTreeOfTopic(this.trees, command.topicId);
      if (loaded.isErr()) return loaded;
      const { tree, topicId } = loaded.unwrap();
      const allowed = this.policy.check(command.actor, tree.productId); // the product comes from the topic, so the topic is read first
      if (allowed.isErr()) return allowed;
      const archived = tree.archiveTopic(topicId, ctx);
      if (archived.isErr()) return archived;
      return this.trees.save(tree);
    }));
  }
}
