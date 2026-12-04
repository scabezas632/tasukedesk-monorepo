import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const CUSTOMER_SUBSCRIPTIONS_COLLECTION = 'customer_subscriptions';

/** One subscription of one agent to a contact or a company (ADR-0140 §1). Ids are BSON UUIDs; nothing about the followed contact or company but its id (golden rule 7). */
export interface CustomerSubscriptionDoc {
  _id: Binary;
  tenantId: Binary;
  agentId: Binary;
  target: string;
  targetId: Binary;
  createdAt: Date;
}

export const CustomerSubscriptionSchema = new Schema<CustomerSubscriptionDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    target: { type: String, required: true },
    targetId: { type: Schema.Types.UUID, required: true },
    createdAt: { type: Date, required: true },
  },
  { collection: CUSTOMER_SUBSCRIPTIONS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030). Names are fixed: the migration that builds them on every location of the organizations' data
// (`2026-12-03-001-customer-subscriptions`) creates the same keys under the same names.
// One subscription per agent and target; it also serves the list, the count and the removal of an agent's subscriptions.
CustomerSubscriptionSchema.index({ tenantId: 1, agentId: 1, target: 1, targetId: 1 }, { unique: true, name: 'customer_subscription_agent_target' });
// Who follows a contact or a company, for the notice of a new ticket (ADR-0140 §2).
CustomerSubscriptionSchema.index({ tenantId: 1, target: 1, targetId: 1 }, { name: 'customer_subscription_target' });
