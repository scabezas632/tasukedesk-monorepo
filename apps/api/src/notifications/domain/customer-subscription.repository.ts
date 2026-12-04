import type { CustomerSubscription, Subscriber, SubscriptionTargetRef } from './customer-subscription.js';

/** The store of the subscriptions of the agents (ADR-0140 §1), of the tenant of the context. Writes join the ambient unit of work. */
export interface CustomerSubscriptionRepository {
  /** Stores it unless the agent already follows that target: then nothing changes. Says whether it was stored. */
  add(subscription: CustomerSubscription): Promise<boolean>;
  /** Removes the subscription of the agent to that target. Says whether there was one. */
  remove(agentId: string, target: SubscriptionTargetRef): Promise<boolean>;
  countOf(agentId: string): Promise<number>;
  /** The agent's subscriptions, newest first. */
  listOf(agentId: string): Promise<readonly CustomerSubscription[]>;
  /** Everyone who follows at least one of the targets, once for each target they follow; none for an empty set. Indexed by target. */
  subscribersOf(targets: readonly SubscriptionTargetRef[]): Promise<readonly Subscriber[]>;
  /**
   * The followed targets in a stable order (contacts and companies by kind, then by id), each one once however many agents follow it, strictly after `after` (the start when `null`).
   * A page holds at most `limit` targets and may hold fewer; an empty page is the end. Indexed by target.
   */
  targetsAfter(after: SubscriptionTargetRef | null, limit: number): Promise<readonly SubscriptionTargetRef[]>;
}
