import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { CUSTOM_FIELD_RULES } from '../../domain/custom-field-catalog.js';

export const TOPIC_TREES_COLLECTION = 'topic_trees';

export interface TopicNodeDoc {
  id: Binary;
  parentTopicId: Binary | null;
  name: string;
  archived: boolean;
  /** ADR-0118 §4: absent on every topic that fixes no rule, documents written before ADR-0118 included. */
  fieldRules?: { fieldId: Binary; rule: string }[];
}

/**
 * One document per product (ADR-0042): `_id` is the product id, so a second tree for a product cannot exist. The rules across topics (depth, cycles,
 * names among siblings) are the aggregate's, checked and saved together under one version: no unique index on names any more.
 */
export interface TopicTreeDoc extends VersionedDoc {
  /** ADR-0030: the tenant the document belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  topics: TopicNodeDoc[];
}

const TopicNodeSchema = new Schema<TopicNodeDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    parentTopicId: { type: Schema.Types.UUID, required: false, default: null },
    name: { type: String, required: true },
    archived: { type: Boolean, required: true },
    // `default: undefined`: a topic without rules stores no key at all, as before ADR-0118.
    fieldRules: { type: [new Schema({ fieldId: { type: Schema.Types.UUID, required: true }, rule: { type: String, required: true, enum: [...CUSTOM_FIELD_RULES] } }, { _id: false })], required: false, default: undefined },
  },
  { _id: false },
);

export const TopicTreeSchema = new Schema<TopicTreeDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    topics: { type: [TopicNodeSchema], required: true },
  },
  { collection: TOPIC_TREES_COLLECTION, versionKey: false, timestamps: false },
);

// A topic is renamed, moved, archived and restored by its own id (`/v1/topics/:topicId/...`): this finds the tree that holds it.
// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
export const TOPIC_ID_INDEX_KEY = { tenantId: 1, 'topics.id': 1 } as const;
TopicTreeSchema.index(TOPIC_ID_INDEX_KEY);
