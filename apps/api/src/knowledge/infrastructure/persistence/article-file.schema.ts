import { Schema } from 'mongoose';
import type { SchemaDefinitionProperty } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** What the rows of the files of the articles have in common, whatever the kind (ADR-0170 §1): ids and dates. The name of the file somebody uploaded is never kept. */
export interface ArticleFileDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  createdAt: Date;
  createdBy: Binary | null;
  usedAt: Date;
  removedAt: Date | null;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;

/** The collection of one kind of file, with what that kind has besides. */
export function articleFileSchema<D extends ArticleFileDoc>(collection: string, own: { readonly [K in Exclude<keyof D, keyof ArticleFileDoc>]: SchemaDefinitionProperty<D[K]> }): Schema<D> {
  const schema = new Schema<D>(
    {
      _id: uuid,
      tenantId: uuid,
      productId: uuid,
      ...own,
      createdAt: { type: Date, required: true },
      createdBy: { type: Schema.Types.UUID, default: null },
      usedAt: { type: Date, required: true },
      removedAt: { type: Date, default: null },
    } as never,
    { collection, versionKey: false, timestamps: false },
  );
  schema.index({ tenantId: 1, productId: 1 }); // the files a deleted product takes with it
  schema.index({ tenantId: 1, removedAt: 1, usedAt: 1 }); // what the sweep reads: the deletions that did not finish, and the files nobody names for long
  return schema;
}
