import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const LINEAR_PRODUCT_LINKS_COLLECTION = 'linear_product_links';
/** ADR-0124 §1: one Linear link per product of an organization. */
export const LINEAR_PRODUCT_LINK_INDEX_KEY = { tenantId: 1, productId: 1 } as const;

/**
 * The Linear link of a product (ADR-0124 §1, §3, §4, §6). A new collection: no existing document changes shape (staging has data). The names of the team
 * and the project are what Linear said when the link was saved, for display only. Status ids of the product are BSON UUIDs, Linear's ids text.
 */
export interface LinearProductLinkDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  workspaceId: string;
  team: { id: string; name: string; key: string };
  project: { id: string; name: string } | null;
  commentMode: string;
  publicMessages: boolean;
  internalNotes: boolean;
  statusesFromLinear: Array<{ linearStateId: string; statusId: Binary }>;
  statusesToLinear: Array<{ statusId: Binary; linearStateId: string }>;
  linkedAt: Date;
  linkedBy: Binary | null;
  updatedAt: Date;
  updatedBy: Binary | null;
}

const fromLinearRow = new Schema({ linearStateId: { type: String, required: true }, statusId: { type: Schema.Types.UUID, required: true } }, { _id: false });
const toLinearRow = new Schema({ statusId: { type: Schema.Types.UUID, required: true }, linearStateId: { type: String, required: true } }, { _id: false });

export const LinearProductLinkSchema = new Schema<LinearProductLinkDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    workspaceId: { type: String, required: true },
    team: { type: new Schema({ id: { type: String, required: true }, name: { type: String, required: true }, key: { type: String, required: true } }, { _id: false }), required: true },
    project: { type: new Schema({ id: { type: String, required: true }, name: { type: String, required: true } }, { _id: false }), default: null },
    commentMode: { type: String, required: true },
    publicMessages: { type: Boolean, required: true },
    internalNotes: { type: Boolean, required: true },
    statusesFromLinear: { type: [fromLinearRow], default: [] },
    statusesToLinear: { type: [toLinearRow], default: [] },
    linkedAt: { type: Date, required: true },
    linkedBy: { type: Schema.Types.UUID, default: null },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.UUID, default: null },
  },
  { collection: LINEAR_PRODUCT_LINKS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// A product's link is read by its product: the unique index serves it and settles two first links at once.
LinearProductLinkSchema.index(LINEAR_PRODUCT_LINK_INDEX_KEY, { unique: true, name: 'linear_product_links_one_per_product' });
