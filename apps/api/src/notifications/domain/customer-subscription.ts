/** ADR-0140 §1: what an agent follows. */
export const SUBSCRIPTION_TARGETS = ['CONTACT', 'COMPANY'] as const;
export type SubscriptionTarget = (typeof SUBSCRIPTION_TARGETS)[number];

export const isSubscriptionTarget = (value: string): value is SubscriptionTarget => (SUBSCRIPTION_TARGETS as readonly string[]).includes(value);

/** ADR-0140 §1: the most subscriptions one agent holds. */
export const MAX_SUBSCRIPTIONS_PER_AGENT = 200;

/** A contact or a company, the thing a subscription follows. */
export interface SubscriptionTargetRef {
  readonly target: SubscriptionTarget;
  readonly targetId: string;
}

/**
 * ADR-0140 §1: an agent follows a contact or a company, for themself only. Unique per agent and target. It stores no channel (the agent's preferences decide that) and no
 * name or address of what it follows: those are read when needed, by whoever may read them.
 */
export interface CustomerSubscription extends SubscriptionTargetRef {
  readonly id: string;
  readonly agentId: string;
  readonly createdAt: Date;
}

/** Who follows a target: what the notices of a new ticket are addressed with (ADR-0140 §2). */
export interface Subscriber extends SubscriptionTargetRef {
  readonly agentId: string;
}
