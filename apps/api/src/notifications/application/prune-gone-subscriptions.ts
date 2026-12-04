import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { SubscriptionTargetRef } from '../domain/customer-subscription.js';
import type { CustomerSubscriptionRepository } from '../domain/customer-subscription.repository.js';
import { SubscriptionNotAllowedError } from '../domain/notification.errors.js';
import type { ExistingCustomers } from './ports/subscribable-customers.js';
import { removeSubscription } from './unfollow-customer.js';

/** How many followed targets are asked about at once. */
const DEFAULT_PAGE_SIZE = 100;

export interface PruneGoneSubscriptionsCommand {
  readonly actor: ActorRef;
  readonly correlationId?: string;
}

/**
 * ADR-0140 §1, ADR-0115 §3: a contact or a company that no longer exists is no longer followed. Today only a deleted product takes contacts with it, so this runs after
 * `products.product-deleted`. It is the system's reaction to an event, never a person's command (golden rule 9: only the system may run it). It walks the followed targets in
 * pages, asks the contacts context which still exist, and drops every subscription to the rest through `removeSubscription`, the path of `UnfollowCustomer` (its
 * `notifications.subscription-removed` event, with ids only), each in its own unit of work: a replay finds nothing left to drop, and what was dropped no longer counts toward the cap.
 */
export class PruneGoneSubscriptions {
  private readonly pageSize: number;

  constructor(
    private readonly deps: {
      readonly subscriptions: CustomerSubscriptionRepository;
      readonly customers: ExistingCustomers;
      readonly events: EventRecorder;
      readonly unitOfWork: UnitOfWork;
      readonly contexts: DomainContextFactory;
      readonly logger: AppLogger;
      readonly pageSize?: number | undefined;
    },
  ) {
    this.pageSize = deps.pageSize ?? DEFAULT_PAGE_SIZE;
  }

  /** Answers how many subscriptions it dropped. */
  async execute(command: PruneGoneSubscriptionsCommand): Promise<Result<number, SubscriptionNotAllowedError>> {
    const { actor } = command;
    if (actor.type !== 'SYSTEM') return Err(new SubscriptionNotAllowedError());
    const ctx = this.deps.contexts.create({ actor, correlationId: command.correlationId });
    let removed = 0;
    let after: SubscriptionTargetRef | null = null;
    for (;;) {
      const page: readonly SubscriptionTargetRef[] = await this.deps.subscriptions.targetsAfter(after, this.pageSize);
      const last = page[page.length - 1];
      if (last === undefined) break;
      after = last;
      const existing = new Set((await this.deps.customers.existingOf(page)).map((t) => `${t.target}/${t.targetId}`));
      const gone = page.filter((t) => !existing.has(`${t.target}/${t.targetId}`));
      if (gone.length === 0) continue;
      for (const subscriber of await this.deps.subscriptions.subscribersOf(gone)) {
        const { agentId, target, targetId } = subscriber;
        const dropped = await this.deps.unitOfWork.run(async (): Promise<Result<number, never>> => Ok((await removeSubscription(this.deps, agentId, { target, targetId }, ctx)) ? 1 : 0));
        removed += dropped.unwrap();
      }
    }
    if (removed > 0) this.deps.logger.info('gone_subscriptions_pruned', { tenantId: actor.tenantId, removed });
    return Ok(removed);
  }
}
