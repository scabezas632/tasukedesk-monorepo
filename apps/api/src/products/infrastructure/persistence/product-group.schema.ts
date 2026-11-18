import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { CustomerIdentityDoc, WidgetAppearanceDoc } from './product.schema.js';

export const PRODUCT_GROUPS_COLLECTION = 'product_groups';

/** ADR-0116 §6: one alias of the group. Ids as BSON UUIDs; the label is configuration written by an administrator, never in events or logs. */
export interface ProductGroupAliasDoc {
  id: Binary;
  productId: Binary;
  topicId: Binary;
  label: string;
}

export interface ProductGroupDoc extends VersionedDoc {
  /** ADR-0030: the tenant the group belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  name: string;
  /** ADR-0116 §4: the member products, in the order they were added. A document that lacks it reads as none (no migration). */
  members?: Binary[];
  /** ADR-0116 §1: the shape a product stores (ADR-0023, ADR-0044); absent or `null` until configured. */
  customerIdentity?: CustomerIdentityDoc | null;
  /** ADR-0116 §5: the group's own widget options, as the kernel parser normalised them; absent or `null` until configured (everything inherits). */
  widgetAppearance?: WidgetAppearanceDoc | null;
  /** ADR-0116 §6: in the order the administrator gave them. A document that lacks it reads as none (no migration). */
  aliases?: ProductGroupAliasDoc[];
  createdAt: Date;
  updatedAt: Date;
}

const AliasSchema = new Schema<ProductGroupAliasDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    topicId: { type: Schema.Types.UUID, required: true },
    label: { type: String, required: true },
  },
  { _id: false },
);

export const ProductGroupSchema = new Schema<ProductGroupDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    members: { type: [Schema.Types.UUID], required: false, default: [] },
    // Both written only by the repository from what the domain parsed (parseCustomerIdentity, parseWidgetAppearance), in the shapes of a product's document:
    // mixed values, so their nested members stay exactly as written (`jwksUri: null` and `publicKeys: []` included). The repository maps them on read.
    customerIdentity: { type: Schema.Types.Mixed, required: false, default: null },
    widgetAppearance: { type: Schema.Types.Mixed, required: false, default: null },
    aliases: { type: [AliasSchema], required: false, default: [] },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: PRODUCT_GROUPS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
// The list of the groups of the organization, oldest first («Productos › Grupos»): ids are time-ordered, so the id order is the creation order.
ProductGroupSchema.index({ tenantId: 1, _id: 1 });
// ADR-0116 §1: the customer token issuer is unique among products AND groups in the whole installation: a question about every tenant, which the global
// directory answers (as for products), never an index of this collection.
