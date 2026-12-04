import type { SubscriptionTarget } from '@tasuke/sdk';

/** ADR-0140 §1: the two things an agent follows, as the panel and the BFF name them. */
export type FollowTarget = SubscriptionTarget;

/** The segment the BFF and the API use in `/me/subscriptions/{contacts|companies}/:id`. */
export const targetSegment = (target: FollowTarget): 'contacts' | 'companies' => (target === 'COMPANY' ? 'companies' : 'contacts');

/** The page of the followed contact or company. */
export const subscriptionPath = (subscription: { readonly target: FollowTarget; readonly targetId: string }): string => `/${targetSegment(subscription.target)}/${subscription.targetId}`;

/** Whether a target is in the list; ids compare whatever their case (the address may be written either way). */
export const isFollowing = (items: ReadonlyArray<{ readonly target: FollowTarget; readonly targetId: string }>, target: FollowTarget, id: string): boolean =>
  items.some((item) => item.target === target && item.targetId.toLowerCase() === id.toLowerCase());
