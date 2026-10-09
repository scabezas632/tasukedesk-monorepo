import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { InvalidTopicDataError, TopicArchivedError, TopicNameTakenError, TopicNotFoundError } from '../domain/topic.errors.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { loadTreeOfTopic } from './load-topic-tree.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface RenameTopicCommand {
  readonly actor: ActorRef;
  readonly topicId: string;
  readonly name: string;
  readonly correlationId?: string;
}

export type RenameTopicError =
  | ProductAdministrationNotAllowedError | TopicNotFoundError | InvalidTopicDataError | TopicArchivedError | TopicNameTakenError | ConcurrencyError;

/** ADR-0017: PRODUCT_ADMIN of the topic's product renames it. Tickets keep pointing at the same topic id. */
export class RenameTopic {
  constructor(
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RenameTopicCommand): Promise<Result<void, RenameTopicError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() => this.unitOfWork.run(async (): Promise<Result<void, RenameTopicError>> => {
      const loaded = await loadTreeOfTopic(this.trees, command.topicId);
      if (loaded.isErr()) return loaded;
      const { tree, topicId } = loaded.unwrap();
      const allowed = this.policy.check(command.actor, tree.productId); // the product comes from the topic, so the topic is read first
      if (allowed.isErr()) return allowed;
      const renamed = tree.renameTopic(topicId, command.name, ctx);
      if (renamed.isErr()) return renamed;
      return this.trees.save(tree);
    }));
  }
}
