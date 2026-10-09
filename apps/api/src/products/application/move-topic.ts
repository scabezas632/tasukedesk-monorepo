import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type {
  TopicArchivedError,
  TopicDepthExceededError,
  TopicMoveCycleError,
  TopicNameTakenError,
  TopicNotFoundError,
  TopicParentNotAvailableError,
} from '../domain/topic.errors.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { loadTreeOfTopic } from './load-topic-tree.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface MoveTopicCommand {
  readonly actor: ActorRef;
  readonly topicId: string;
  /** The new parent, as the caller typed it; `null` makes the topic a root. */
  readonly parentTopicId: string | null;
  readonly correlationId?: string;
}

export type MoveTopicError =
  | ProductAdministrationNotAllowedError
  | TopicNotFoundError
  | TopicArchivedError
  | TopicParentNotAvailableError
  | TopicMoveCycleError
  | TopicDepthExceededError
  | TopicNameTakenError
  | ConcurrencyError;

/**
 * ADR-0042: PRODUCT_ADMIN of the topic's product changes its parent; its subtree moves with it and every id stays, so tickets keep their topic. The tree refuses a cycle,
 * more than three levels and a name taken among the new siblings; the parent must be an active topic of the same tree (another product's is not in it).
 */
export class MoveTopic {
  constructor(
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: MoveTopicCommand): Promise<Result<void, MoveTopicError>> {
    const parentTopicId = command.parentTopicId === null ? null : (canonicalUuid(command.parentTopicId) ?? command.parentTopicId);
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() => this.unitOfWork.run(async (): Promise<Result<void, MoveTopicError>> => {
      const loaded = await loadTreeOfTopic(this.trees, command.topicId);
      if (loaded.isErr()) return loaded;
      const { tree, topicId } = loaded.unwrap();
      const allowed = this.policy.check(command.actor, tree.productId); // the product comes from the topic, so the topic is read first
      if (allowed.isErr()) return allowed;
      const moved = tree.moveTopic(topicId, parentTopicId, ctx);
      if (moved.isErr()) return moved;
      return this.trees.save(tree);
    }));
  }
}
