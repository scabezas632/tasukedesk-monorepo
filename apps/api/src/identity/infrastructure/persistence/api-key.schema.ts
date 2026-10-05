import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const API_KEYS_COLLECTION = 'api_keys';

export interface ApiKeyDoc extends VersionedDoc {
  productId: Binary;
  label: string;
  scopes: string[];
  prefix: string;
  /** SHA-256 hex of the secret. Never the plaintext, which exists only in the creation response. */
  secretHash: string;
  createdBy: Binary;
  createdAt: Date;
  /** Absent on insert (the schema defaults it to null): only `touchLastUsed` writes it. */
  lastUsedAt?: Date | null;
  revokedAt: Date | null;
}

export const ApiKeySchema = new Schema<ApiKeyDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    label: { type: String, required: true },
    scopes: { type: [String], required: true },
    prefix: { type: String, required: true },
    secretHash: { type: String, required: true },
    createdBy: { type: Schema.Types.UUID, required: true },
    createdAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { collection: API_KEYS_COLLECTION, versionKey: false, timestamps: false },
);

// The lookup of every authenticated request. Unique: a second key with the same prefix would make authentication ambiguous.
ApiKeySchema.index({ prefix: 1 }, { unique: true });
// The list of keys (newest first by id): the keys of a product start from their product and end in the order of the page; the whole list reads `_id` backwards. It
// replaces the index by product alone, which this one serves as a prefix.
ApiKeySchema.index({ productId: 1, _id: -1 });
