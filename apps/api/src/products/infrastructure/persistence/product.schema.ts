import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';

export const PRODUCTS_COLLECTION = 'products';

/** How the product proves who its customers are (ADR-0023). Configuration, not personal data. */
export interface CustomerIdentityDoc {
  issuer: string;
  /** The key set URL, or `null` when the product configured its keys (ADR-0023, ADR-0044). */
  jwksUri: string | null;
  /** The configured public keys, public members only; absent on a document stored before ADR-0044, which is none. */
  publicKeys?: CustomerPublicKeyDoc[];
  algorithms: string[];
  /** ADR-0044: the origins of the widget's pages; absent on a document stored before it, which is none. */
  allowedOrigins?: string[];
}

/** A configured public key (a public JWK). Public by definition: configuration, not a secret. */
export interface CustomerPublicKeyDoc {
  kid: string;
  kty: 'RSA' | 'EC' | 'OKP';
  crv?: string;
  x?: string;
  y?: string;
  n?: string;
  e?: string;
}

const CustomerPublicKeySchema = new Schema<CustomerPublicKeyDoc>(
  {
    kid: { type: String, required: true },
    kty: { type: String, required: true },
    crv: { type: String, required: false },
    x: { type: String, required: false },
    y: { type: String, required: false },
    n: { type: String, required: false },
    e: { type: String, required: false },
  },
  { _id: false },
);

export interface ProductDoc extends VersionedDoc {
  name: string;
  prefix: string;
  active: boolean;
  customerIdentity: CustomerIdentityDoc | null;
}

const CustomerIdentitySchema = new Schema<CustomerIdentityDoc>(
  {
    issuer: { type: String, required: true },
    jwksUri: { type: String, required: false, default: null },
    publicKeys: { type: [CustomerPublicKeySchema], required: false, default: [] },
    algorithms: { type: [String], required: true },
    allowedOrigins: { type: [String], required: false, default: [] },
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
// ADR-0044: the preflight of a browser asks whether ANY active product allows an origin (it cannot name the product); a multikey index answers it.
export const ALLOWED_ORIGIN_INDEX_KEY = { 'customerIdentity.allowedOrigins': 1, active: 1 } as const;
ProductSchema.index(ALLOWED_ORIGIN_INDEX_KEY);
