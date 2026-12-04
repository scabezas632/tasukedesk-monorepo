import { NOTIFICATIONS_SUBSCRIPTION_REMOVED } from '@tasuke/contracts';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { SubscriptionTarget } from '../domain/customer-subscription.js';
import type { CustomerSubscriptionRepository } from '../domain/customer-subscription.repository.js';
import { SubscriptionNotAllowedError } from '../domain/notification.errors.js';
import { agentOf } from './follow-customer.js';

export interface UnfollowCustomerCommand {
  readonly actor: ActorRef;
  readonly target: SubscriptionTarget;
  readonly targetId: string;
  readonly correlationId?: string;
}

/**
 * ADR-0140 §1: an agent drops their own subscription. There is no read check (golden rule 9 asks only who the actor is): one can always drop what one follows, even a
 * contact or a company one can no longer read. Dropping what was not followed is Ok and records nothing; otherwise the removal and its event, with ids only
 * (`notifications.subscription-removed`), are one unit of work.
 */
export class UnfollowCustomer {
  constructor(
    private readonly deps: {
      readonly subscriptions: CustomerSubscriptionRepository;
      readonly events: EventRecorder;
      readonly unitOfWork: UnitOfWork;
      readonly contexts: DomainContextFactory;
    },
  ) {}

  async execute(command: UnfollowCustomerCommand): Promise<Result<void, SubscriptionNotAllowedError>> {
    const { actor, target } = command;
    const agent = agentOf(actor);
    if (agent === undefined) return Err(new SubscriptionNotAllowedError());
    const targetId = canonicalUuid(command.targetId);
    if (targetId === undefined) return Ok(undefined); // no subscription can name it
    const ctx = this.deps.contexts.create({ actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<void, SubscriptionNotAllowedError>> => {
      const removed = await this.deps.subscriptions.remove(agent.agentId, { target, targetId });
      if (!removed) return Ok(undefined);
      await this.deps.events.record([
        eventOf(NOTIFICATIONS_SUBSCRIPTION_REMOVED, { type: 'AgentSubscriptions', id: agent.agentId, productId: null }, { agentId: agent.agentId, target, targetId }, ctx),
      ]);
      return Ok(undefined);
    });
  }
}
