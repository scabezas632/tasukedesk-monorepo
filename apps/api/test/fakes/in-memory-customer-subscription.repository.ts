import type { CustomerSubscription, Subscriber, SubscriptionTargetRef } from '../../src/notifications/domain/customer-subscription.js';
import type { CustomerSubscriptionRepository } from '../../src/notifications/domain/customer-subscription.repository.js';
import { TenantRows } from '../in-memory/tenant-rows.js';
import { testTenants } from '../support/tenant.js';

/** The row of the current tenant: `TenantRows` refuses an id another tenant holds, and the same agent may follow the same target in two tenants. */
const keyOf = (agentId: string, { target, targetId }: SubscriptionTargetRef): string => `${testTenants.current()}/${agentId}/${target}/${targetId}`;

/** Same contract as `MongoCustomerSubscriptionRepository`: the subscriptions of the agents, per tenant, unique per agent and target. */
export class InMemoryCustomerSubscriptionRepository implements CustomerSubscriptionRepository {
  private readonly rows = new TenantRows<CustomerSubscription>();

  add(subscription: CustomerSubscription): Promise<boolean> {
    const key = keyOf(subscription.agentId, subscription);
    if (this.rows.get(key) !== undefined) return Promise.resolve(false);
    this.rows.set(key, subscription);
    return Promise.resolve(true);
  }

  remove(agentId: string, target: SubscriptionTargetRef): Promise<boolean> {
    const key = keyOf(agentId, target);
    const existed = this.rows.get(key) !== undefined;
    this.rows.delete(key);
    return Promise.resolve(existed);
  }

  countOf(agentId: string): Promise<number> {
    return Promise.resolve(this.rows.values().filter((row) => row.agentId === agentId).length);
  }

  listOf(agentId: string): Promise<readonly CustomerSubscription[]> {
    const own = this.rows.values().filter((row) => row.agentId === agentId);
    return Promise.resolve(own.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1)));
  }

  targetsAfter(after: SubscriptionTargetRef | null, limit: number): Promise<readonly SubscriptionTargetRef[]> {
    const order = (t: SubscriptionTargetRef): string => `${t.target}/${t.targetId}`;
    const distinct = new Map(this.rows.values().map((row) => [order(row), { target: row.target, targetId: row.targetId }] as const));
    const after_ = after === null ? undefined : order(after);
    const sorted = [...distinct.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).filter(([key]) => after_ === undefined || key > after_);
    return Promise.resolve(sorted.slice(0, Math.max(limit, 0)).map(([, ref]) => ref));
  }

  subscribersOf(targets: readonly SubscriptionTargetRef[]): Promise<readonly Subscriber[]> {
    const wanted = new Set(targets.map((t) => `${t.target}/${t.targetId}`));
    return Promise.resolve(this.rows.values().filter((row) => wanted.has(`${row.target}/${row.targetId}`)).map(({ agentId, target, targetId }) => ({ agentId, target, targetId })));
  }
}
