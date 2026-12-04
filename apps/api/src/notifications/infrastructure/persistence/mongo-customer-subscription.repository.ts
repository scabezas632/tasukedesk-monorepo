import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { isSubscriptionTarget } from '../../domain/customer-subscription.js';
import type { CustomerSubscription, Subscriber, SubscriptionTargetRef } from '../../domain/customer-subscription.js';
import type { CustomerSubscriptionRepository } from '../../domain/customer-subscription.repository.js';
import type { CustomerSubscriptionDoc } from './customer-subscription.schema.js';

/** An id the use case canonicalized; one that is not (a bug or a stray value) matches nothing instead of throwing in BSON. */
const binaryOf = (value: string) => {
  const id = canonicalUuid(value);
  return id === undefined ? undefined : toBinary(id);
};

const toDomain = (doc: CustomerSubscriptionDoc): CustomerSubscription => ({
  id: fromBinary(doc._id),
  agentId: fromBinary(doc.agentId),
  target: doc.target as CustomerSubscription['target'], // written from a SubscriptionTarget
  targetId: fromBinary(doc.targetId),
  createdAt: doc.createdAt,
});

/** The subscriptions in MongoDB (`customer_subscriptions`), always through the tenant chokepoint (ADR-0030). Writes join the ambient unit of work. */
export class MongoCustomerSubscriptionRepository implements CustomerSubscriptionRepository {
  constructor(private readonly subscriptions: TenantScopedCollection<CustomerSubscriptionDoc>) {}

  async add(subscription: CustomerSubscription): Promise<boolean> {
    // Upsert on (agent, target): the unique index makes a concurrent duplicate fail, and a retry then matches and inserts nothing.
    const result = await this.subscriptions.updateOne(
      { agentId: toBinary(subscription.agentId), target: subscription.target, targetId: toBinary(subscription.targetId) },
      { $setOnInsert: { _id: toBinary(subscription.id), createdAt: subscription.createdAt } },
      { upsert: true },
    );
    return result.matchedCount === 0; // an upsert that matched nothing inserted
  }

  async remove(agentId: string, { target, targetId }: SubscriptionTargetRef): Promise<boolean> {
    const [agent, followed] = [binaryOf(agentId), binaryOf(targetId)];
    if (agent === undefined || followed === undefined) return false;
    return (await this.subscriptions.deleteOne({ agentId: agent, target, targetId: followed })).deletedCount > 0;
  }

  async countOf(agentId: string): Promise<number> {
    const agent = binaryOf(agentId);
    return agent === undefined ? 0 : this.subscriptions.countDocuments({ agentId: agent });
  }

  async listOf(agentId: string): Promise<readonly CustomerSubscription[]> {
    const agent = binaryOf(agentId);
    if (agent === undefined) return [];
    return (await this.subscriptions.find({ agentId: agent }, { sort: { createdAt: -1, _id: -1 } })).map(toDomain);
  }

  async targetsAfter(after: SubscriptionTargetRef | null, limit: number): Promise<readonly SubscriptionTargetRef[]> {
    if (limit <= 0) return [];
    const cursor = after === null ? undefined : binaryOf(after.targetId);
    if (after !== null && cursor === undefined) return [];
    // Mongoose refuses `$gt` on a UUID path, so the id compares through `$expr` (the index still serves it, on the target prefix). Rows, not distinct targets (the tenant chokepoint offers no aggregation): ordered by the target index, so the followers of one target are neighbours and collapse below.
    const filter = after === null || cursor === undefined ? {} : { $or: [{ target: { $gt: after.target } }, { target: after.target, $expr: { $gt: ['$targetId', cursor] } }] };
    const docs = await this.subscriptions.find(filter, { sort: { target: 1, targetId: 1 }, limit, projection: { target: 1, targetId: 1 } });
    const seen = new Set<string>();
    return docs.flatMap((doc) => {
      const ref = { target: doc.target as SubscriptionTargetRef['target'], targetId: fromBinary(doc.targetId) };
      const key = `${ref.target}/${ref.targetId}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [ref];
    });
  }

  async subscribersOf(targets: readonly SubscriptionTargetRef[]): Promise<readonly Subscriber[]> {
    const alternatives = targets.flatMap(({ target, targetId }) => {
      const followed = binaryOf(targetId);
      return isSubscriptionTarget(target) && followed !== undefined ? [{ target, targetId: followed }] : [];
    });
    if (alternatives.length === 0) return [];
    const docs = await this.subscriptions.find({ $or: alternatives });
    return docs.map((doc) => ({ agentId: fromBinary(doc.agentId), target: doc.target as Subscriber['target'], targetId: fromBinary(doc.targetId) }));
  }
}
