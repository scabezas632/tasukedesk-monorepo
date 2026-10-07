import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TOPICS_COLLECTION = 'topics';

export interface TopicDoc extends VersionedDoc {
  productId: Binary;
  name: string;
  /** `topicNameKey(name)`: what the unique index compares, so letter case and accent forms do not make two topics. */
  nameKey: string;
  archived: boolean;
}

export const TopicSchema = new Schema<TopicDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    nameKey: { type: String, required: true },
    archived: { type: Boolean, required: true },
  },
  { collection: TOPICS_COLLECTION, versionKey: false, timestamps: false },
);

// Two ACTIVE topics of a product never share a name. Unique and PARTIAL: archived topics are not indexed, so an archived
// topic frees its name and any number of them coexist. The index, not a read before the write, is what makes two concurrent
// creations (or renames) of one name impossible: the loser fails with a duplicate key.
export const TOPIC_NAME_INDEX_KEY = { productId: 1, nameKey: 1 } as const;
TopicSchema.index(TOPIC_NAME_INDEX_KEY, { unique: true, partialFilterExpression: { archived: false } });
// The list of the topics of a product, newest first: keyset pages on the id, so the index ends in the order of the page (a page reads in order and stops at the limit).
TopicSchema.index({ productId: 1, _id: -1 });
