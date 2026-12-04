import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { SubscriptionTarget } from '../domain/customer-subscription.js';
import type { CustomerSubscriptionRepository } from '../domain/customer-subscription.repository.js';
import { SubscriptionNotAllowedError } from '../domain/notification.errors.js';
import { agentOf } from './follow-customer.js';
import type { SubscribableCustomers } from './ports/subscribable-customers.js';

/** One subscription as the agent reads it. `name` and `companyName` are `null` for what the agent can no longer read, so it can still be removed. */
export interface MySubscriptionRow {
  readonly target: SubscriptionTarget;
  readonly targetId: string;
  readonly name: string | null;
  readonly companyName: string | null;
  readonly createdAt: Date;
}

/** ADR-0140 §6: `GET /v1/me/subscriptions`. The agent's own subscriptions, newest first (at most 200, so no page). Only an agent has them. */
export class ListMySubscriptions {
  constructor(private readonly deps: { readonly subscriptions: CustomerSubscriptionRepository; readonly customers: SubscribableCustomers }) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<readonly MySubscriptionRow[], SubscriptionNotAllowedError>> {
    const agent = agentOf(query.actor);
    if (agent === undefined) return Err(new SubscriptionNotAllowedError());
    const own = await this.deps.subscriptions.listOf(agent.agentId);
    if (own.length === 0) return Ok([]);
    const named = await this.deps.customers.namesOf(query.actor, own.map(({ target, targetId }) => ({ target, targetId })));
    const nameOf = new Map(named.map((n) => [`${n.target}/${n.targetId}`, n]));
    return Ok(
      own.map(({ target, targetId, createdAt }) => {
        const found = nameOf.get(`${target}/${targetId}`);
        return { target, targetId, name: found?.name ?? null, companyName: found?.companyName ?? null, createdAt };
      }),
    );
  }
}
