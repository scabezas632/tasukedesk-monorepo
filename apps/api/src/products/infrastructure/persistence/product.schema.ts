import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';

export const PRODUCTS_COLLECTION = 'products';

export interface ProductDoc extends VersionedDoc {
  name: string;
  prefix: string;
  active: boolean;
}

export const ProductSchema = new Schema<ProductDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    name: { type: String, required: true },
    prefix: { type: String, required: true },
    active: { type: Boolean, required: true },
  },
  { collection: PRODUCTS_COLLECTION, versionKey: false, timestamps: false },
);

// Ticket numbers are `{prefix}-{sequence}` (ADR-0018): two products with one prefix would mint the same numbers. The unique
// index, not a read before the write, is what makes two concurrent creations of one prefix impossible.
ProductSchema.index({ prefix: 1 }, { unique: true });
