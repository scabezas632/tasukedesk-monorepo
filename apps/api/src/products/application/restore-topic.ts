import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { TopicNameTakenError, TopicNotFoundError, TopicParentArchivedError } from '../domain/topic.errors.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { loadTreeOfTopic } from './load-topic-tree.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface RestoreTopicCommand {
  readonly actor: ActorRef;
  readonly topicId: string;
  readonly correlationId?: string;
}

export type RestoreTopicError = ProductAdministrationNotAllowedError | TopicNotFoundError | TopicParentArchivedError | TopicNameTakenError | ConcurrencyError;

/** ADR-0042: PRODUCT_ADMIN of the topic's product brings an archived topic back. Its parent must be active and its name still free among its active siblings. Idempotent. */
export class RestoreTopic {
  constructor(
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RestoreTopicCommand): Promise<Result<void, RestoreTopicError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() => this.unitOfWork.run(async (): Promise<Result<void, RestoreTopicError>> => {
      const loaded = await loadTreeOfTopic(this.trees, command.topicId);
      if (loaded.isErr()) return loaded;
      const { tree, topicId } = loaded.unwrap();
      const allowed = this.policy.check(command.actor, tree.productId);
      if (allowed.isErr()) return allowed;
      const restored = tree.restoreTopic(topicId, ctx);
      if (restored.isErr()) return restored;
      return this.trees.save(tree);
    }));
  }
}
