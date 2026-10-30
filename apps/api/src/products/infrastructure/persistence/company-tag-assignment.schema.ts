import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const COMPANY_TAG_ASSIGNMENTS_COLLECTION = 'company_tags';

/** ADR-0091 §3: the tags of a product's catalog a company of the organization has in that product. Ids only (golden rule 7); a company without tags has no row. */
export interface CompanyTagAssignmentDoc {
  _id: Binary;
  /** ADR-0030: the tenant the row belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  companyId: Binary;
  /** In the order they were set; at most 50 (the domain's `MAX_TAGS_PER_COMPANY`). */
  tagIds: Binary[];
}

export const CompanyTagAssignmentSchema = new Schema<CompanyTagAssignmentDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    companyId: { type: Schema.Types.UUID, required: true },
    tagIds: { type: [{ type: Schema.Types.UUID }], required: true },
  },
  { collection: COMPANY_TAG_ASSIGNMENTS_COLLECTION, versionKey: false, timestamps: false },
);

// One row per (product, company): the unique key the upsert writes on. It is also the companies with tags of a product, by id, newest first.
CompanyTagAssignmentSchema.index({ tenantId: 1, productId: 1, companyId: 1 }, { unique: true });
// The page of a company: its tags in each product, in one read (and what the inbox read field of §4 recomputes for a ticket).
CompanyTagAssignmentSchema.index({ tenantId: 1, companyId: 1, productId: 1 });
