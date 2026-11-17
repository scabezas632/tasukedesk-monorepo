import { randomUUID } from 'node:crypto';
import type { Connection, Model } from 'mongoose';
import { Schema } from 'mongoose';
import { toBinary } from '../../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../src/shared/infrastructure/persistence/uuid-binary.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from './tenant.js';

/** The product a test deletes, and the one it keeps (ADR-0115 §3). */
export const ERASED_PRODUCT = '00000000-0000-7000-8000-00000000e0a1';
export const KEPT_PRODUCT = '00000000-0000-7000-8000-00000000e0b1';
export const ERASURE_TARGET = { tenantId: TEST_TENANT_ID, productId: ERASED_PRODUCT } as const;

/** Which copy a seeded document is: of the deleted product, of the kept one, or of the deleted product's id in ANOTHER tenant (a guard of the tenant filter). */
export type SeedCopy = 'erased' | 'kept' | 'other-tenant';

/** A model over any collection, without a schema of its own: the erasers only count and delete through a tenant-scoped collection. */
export const looseModel = (connection: Connection, collection: string): Model<object> =>
  connection.models[collection] ?? connection.model<object>(collection, new Schema({ _id: { type: Schema.Types.UUID } }, { strict: false, collection, versionKey: false }));

/**
 * Inserts the documents `make` builds for the deleted product and for the kept one in the test tenant and, unless the collection keeps ONE document per product
 * (`_id` the product id, which no other tenant can repeat), for the deleted product's id in another tenant. Each document carries the copy it is in `seedCopy`.
 */
export async function seedForProducts(connection: Connection, collection: string, make: (productId: Binary) => Record<string, unknown>, options: { readonly onePerProduct?: boolean } = {}): Promise<void> {
  const copies: ReadonlyArray<readonly [SeedCopy, string, string]> = [
    ['erased', TEST_TENANT_ID, ERASED_PRODUCT],
    ['kept', TEST_TENANT_ID, KEPT_PRODUCT],
    ...(options.onePerProduct === true ? [] : [['other-tenant', OTHER_TENANT_ID, ERASED_PRODUCT] as const]),
  ];
  await connection.collection(collection).insertMany(copies.map(([seedCopy, tenantId, productId]) => ({ _id: toBinary(randomUUID()), ...make(toBinary(productId)), tenantId: toBinary(tenantId), seedCopy }) as never));
}

/** The copies left in a collection, sorted: after erasing the deleted product, `['kept', 'other-tenant']` (or `['kept']`). */
export async function copiesLeft(connection: Connection, collection: string): Promise<SeedCopy[]> {
  const docs = await connection.collection(collection).find({}, { projection: { seedCopy: 1 } }).toArray();
  return docs.map((doc) => doc['seedCopy'] as SeedCopy).sort();
}
