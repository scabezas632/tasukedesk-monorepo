import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TOPIC_TREES_COLLECTION = 'topic_trees';

export interface TopicNodeDoc {
  id: Binary;
  parentTopicId: Binary | null;
  name: string;
  archived: boolean;
}

/**
 * One document per product (ADR-0042): `_id` is the product id, so a second tree for a product cannot exist. The rules across topics (depth, cycles,
 * names among siblings) are the aggregate's, checked and saved together under one version: no unique index on names any more.
 */
export interface TopicTreeDoc extends VersionedDoc {
  topics: TopicNodeDoc[];
}

const TopicNodeSchema = new Schema<TopicNodeDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    parentTopicId: { type: Schema.Types.UUID, required: false, default: null },
    name: { type: String, required: true },
    archived: { type: Boolean, required: true },
  },
  { _id: false },
);

export const TopicTreeSchema = new Schema<TopicTreeDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    topics: { type: [TopicNodeSchema], required: true },
  },
  { collection: TOPIC_TREES_COLLECTION, versionKey: false, timestamps: false },
);

// A topic is renamed, moved, archived and restored by its own id (`/v1/topics/:topicId/...`): this finds the tree that holds it.
export const TOPIC_ID_INDEX_KEY = { 'topics.id': 1 } as const;
TopicTreeSchema.index(TOPIC_ID_INDEX_KEY);
