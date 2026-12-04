import type { MySubscriptionList } from '@tasuke/contracts';
import type { MySubscriptionRow } from '../../application/list-my-subscriptions.js';
import type { SubscriptionTarget } from '../../domain/customer-subscription.js';

/** The segment of the path that names what is followed: `/v1/me/subscriptions/contacts/:id` and `/v1/me/subscriptions/companies/:id`. */
export type SubscriptionPathKind = 'contacts' | 'companies';

export const subscriptionTargetOf = (kind: SubscriptionPathKind): SubscriptionTarget => (kind === 'contacts' ? 'CONTACT' : 'COMPANY');

/** What the agent reads of their subscriptions: the facts of the rows with the instants as text, and nothing the rows do not carry. */
export const mySubscriptionList = (rows: readonly MySubscriptionRow[]): MySubscriptionList => ({
  items: rows.map((row) => ({ target: row.target, targetId: row.targetId, name: row.name, companyName: row.companyName, createdAt: row.createdAt.toISOString() })),
});
