import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';

export const PRODUCTS_COLLECTION = 'products';

/** How the product proves who its customers are (ADR-0023). Configuration, not personal data. */
export interface CustomerIdentityDoc {
  issuer: string;
  jwksUri: string;
  algorithms: string[];
}

export interface ProductDoc extends VersionedDoc {
  name: string;
  prefix: string;
  active: boolean;
  customerIdentity: CustomerIdentityDoc | null;
}

const CustomerIdentitySchema = new Schema<CustomerIdentityDoc>(
  {
    issuer: { type: String, required: true },
    jwksUri: { type: String, required: true },
    algorithms: { type: [String], required: true },
  },
  { _id: false },
);

export const ProductSchema = new Schema<ProductDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    name: { type: String, required: true },
    prefix: { type: String, required: true },
    active: { type: Boolean, required: true },
    customerIdentity: { type: CustomerIdentitySchema, required: false, default: null },
  },
  { collection: PRODUCTS_COLLECTION, versionKey: false, timestamps: false },
);

// Ticket numbers are `{prefix}-{sequence}` (ADR-0018): two products with one prefix would mint the same numbers. The unique
// index, not a read before the write, is what makes two concurrent creations of one prefix impossible.
ProductSchema.index({ prefix: 1 }, { unique: true });
// ADR-0023: one customer token issuer belongs to one product, so a token of a product never opens tickets of another. Partial:
// only products that configured one are indexed (the others hold `null`), and the loser of two concurrent writers fails with a duplicate key.
export const CUSTOMER_ISSUER_INDEX_KEY = { 'customerIdentity.issuer': 1 } as const;
ProductSchema.index(CUSTOMER_ISSUER_INDEX_KEY, { unique: true, partialFilterExpression: { 'customerIdentity.issuer': { $type: 'string' } } });
