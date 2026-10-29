import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AUTOMATION_RULES_COLLECTION = 'automation_rules';
export const AUTOMATION_RULE_ORDERS_COLLECTION = 'automation_rule_orders';
export const AUTOMATION_RULE_TOMBSTONES_COLLECTION = 'automation_rule_tombstones';

/** A part of a rule as stored: its domain shape with every id as a BSON UUID (`automation-rule.mapper.ts`). */
export type StoredPart = Record<string, unknown>;

/**
 * ADR-0085 §9, rolling update: a rule stored `enabled: false` with this `activation` is ENABLED for this release and disabled for the previous one (v0.5.0
 * reads `enabled` alone), so the migrated notice rules that were on never run on a process of the previous release, which still sends those notices with
 * its old handlers. The post-rollout step makes them plain enabled (`MongoPendingAutomationRules`).
 */
export const PENDING_ACTIVATION = 'PENDING';

/**
 * One automation rule (ADR-0085). A new collection: nothing existing changes shape. The trigger, the conditions and the actions are a closed set of small
 * shapes the domain validates, stored as they are with their ids as BSON UUIDs; nothing queries inside them (the engine reads a product's rules whole).
 */
export interface AutomationRuleDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  name: string;
  enabled: boolean;
  /** `PENDING_ACTIVATION` while the rule waits for the post-rollout step; absent (or `null`) otherwise. */
  activation?: typeof PENDING_ACTIVATION | null;
  trigger: StoredPart;
  conditions: { all: StoredPart[]; any: StoredPart[] };
  actions: StoredPart[];
  stopProcessing: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const AutomationRuleSchema = new Schema<AutomationRuleDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    enabled: { type: Boolean, required: true },
    activation: { type: String },
    trigger: { type: Schema.Types.Mixed, required: true },
    conditions: { type: Schema.Types.Mixed, required: true },
    actions: { type: Schema.Types.Mixed, required: true },
    stopProcessing: { type: Boolean, required: true },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: AUTOMATION_RULES_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030). The rules of one product: the admin list and the engine's read.
AutomationRuleSchema.index({ tenantId: 1, productId: 1, _id: 1 });

/**
 * The ordered list of a product's rules (ADR-0085 §4, §7): one document per product, `_id` is the product id, so a second list for a product cannot exist
 * (two first rules created at once: the loser's insert is a duplicate `_id`, a ConcurrencyError) and no other index is needed.
 */
export interface AutomationRuleOrderDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ruleIds: Binary[];
}

export const AutomationRuleOrderSchema = new Schema<AutomationRuleOrderDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ruleIds: { type: [{ type: Schema.Types.UUID }], default: [] },
  },
  { collection: AUTOMATION_RULE_ORDERS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

/**
 * What a deleted rule leaves (ADR-0085 §5): its id (`_id`, the rule's), its product and the name it had, written in the transaction of the delete so the history
 * keeps naming it. A new collection: nothing existing changes shape, and rules deleted before it existed have none. Never read as a rule.
 */
export interface AutomationRuleTombstoneDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  name: string;
  deletedAt: Date;
}

export const AutomationRuleTombstoneSchema = new Schema<AutomationRuleTombstoneDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    deletedAt: { type: Date, required: true },
  },
  { collection: AUTOMATION_RULE_TOMBSTONES_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030): the labels of one product.
AutomationRuleTombstoneSchema.index({ tenantId: 1, productId: 1, _id: 1 });
