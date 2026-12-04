import { NOTIFICATIONS_SUBSCRIPTION_ADDED } from '@tasuke/contracts';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { MAX_SUBSCRIPTIONS_PER_AGENT } from '../domain/customer-subscription.js';
import type { SubscriptionTarget } from '../domain/customer-subscription.js';
import type { CustomerSubscriptionRepository } from '../domain/customer-subscription.repository.js';
import { SubscriptionLimitReachedError, SubscriptionNotAllowedError, SubscriptionTargetNotFoundError } from '../domain/notification.errors.js';
import type { SubscribableCustomers } from './ports/subscribable-customers.js';

type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;

/** The agent behind a subscription, or `undefined` for anybody else: a customer, a service and the system never follow (ADR-0140 §1). */
export const agentOf = (actor: ActorRef): AgentActor | undefined => (actor.type === 'AGENT' ? actor : undefined);

export interface FollowCustomerCommand {
  readonly actor: ActorRef;
  readonly target: SubscriptionTarget;
  readonly targetId: string;
  readonly correlationId?: string;
}

export type FollowCustomerError = SubscriptionNotAllowedError | SubscriptionTargetNotFoundError | SubscriptionLimitReachedError;

/**
 * ADR-0140 §1: an agent follows a contact or a company for themself. The policy is here (golden rule 9): the actor is an agent with a role in some product, `VIEWER`
 * included (an organization administrator with none follows nothing, as they read no contacts), and reads the target: what they cannot read does not exist for them (404).
 * Following what is already followed is Ok and records nothing; past 200 subscriptions it is the limit error. The subscription and its event, with ids only
 * (`notifications.subscription-added`), are one unit of work.
 */
export class FollowCustomer {
  constructor(
    private readonly deps: {
      readonly subscriptions: CustomerSubscriptionRepository;
      readonly customers: SubscribableCustomers;
      readonly events: EventRecorder;
      readonly unitOfWork: UnitOfWork;
      readonly contexts: DomainContextFactory;
    },
  ) {}

  async execute(command: FollowCustomerCommand): Promise<Result<void, FollowCustomerError>> {
    const { actor, target } = command;
    const agent = agentOf(actor);
    if (agent === undefined || agent.memberships.length === 0) return Err(new SubscriptionNotAllowedError());
    const targetId = canonicalUuid(command.targetId);
    if (targetId === undefined || !(await this.deps.customers.canRead(actor, { target, targetId }))) return Err(new SubscriptionTargetNotFoundError());

    const ctx = this.deps.contexts.create({ actor, correlationId: command.correlationId });
    const { subscriptions } = this.deps;
    return this.deps.unitOfWork.run(async (): Promise<Result<void, FollowCustomerError>> => {
      if ((await subscriptions.countOf(agent.agentId)) >= MAX_SUBSCRIPTIONS_PER_AGENT) {
        // At the limit only what is already followed is still Ok.
        const followed = (await subscriptions.listOf(agent.agentId)).some((s) => s.target === target && s.targetId === targetId);
        return followed ? Ok(undefined) : Err(new SubscriptionLimitReachedError(MAX_SUBSCRIPTIONS_PER_AGENT));
      }
      const id = ctx.nextId();
      const added = await subscriptions.add({ id, agentId: agent.agentId, target, targetId, createdAt: ctx.now });
      if (!added) return Ok(undefined);
      await this.deps.events.record([
        eventOf(NOTIFICATIONS_SUBSCRIPTION_ADDED, { type: 'AgentSubscriptions', id: agent.agentId, productId: null }, { agentId: agent.agentId, target, targetId }, ctx),
      ]);
      return Ok(undefined);
    });
  }
}
